import * as THREE from "three";
import type {
  MaterialRecord,
  MeshRecord,
  MotionRecord,
  PrimitiveRecord,
  Quat,
  Role,
  SceneDefinition,
  SceneKit,
  SceneNode,
  TransformRecord,
  Vec2,
  Vec3,
} from "./scene.js";
import type { Console } from "./consoles.js";
import { assertNever } from "./assert-never.js";
import { makeConsoleMaterial, makeConsoleSky, makePsxMaterial, makeRoleTexture, roleTextureKey } from "./surface.js";

/** Per-console geometry detail. PSX keeps the authored tessellation. */
const detail = {
  psx: {
    segments: 1,
    sphereRings: 0,
    torusRings: 0,
    torusSegments: 0,
    islandSectors: 24,
    islandRings: [0.46],
    archPieces: 12,
  },
  n64: {
    segments: 1.5,
    sphereRings: 1,
    torusRings: 6,
    torusSegments: 20,
    islandSectors: 32,
    islandRings: [0.33, 0.66],
    archPieces: 16,
  },
  dreamcast: {
    segments: 2,
    sphereRings: 4,
    torusRings: 8,
    torusSegments: 32,
    islandSectors: 48,
    islandRings: [0.25, 0.5, 0.75],
    archPieces: 24,
  },
} as const satisfies Record<Console, unknown>;

/** Distance fog multipliers for [near, far]. */
const fogScale: Readonly<Record<Console, readonly [number, number]>> = {
  psx: [1, 1],
  n64: [0.6, 0.85],
  dreamcast: [1.1, 1.35],
};

/** A mesh that replays exported motion samples. */
type SampledAnimation = {
  readonly kind: "sampled";
  readonly mesh: THREE.Mesh;
  readonly samples: MotionRecord;
};

/** A mesh that spins about an axis from its starting orientation. */
type SpinAnimation = {
  readonly kind: "spin";
  readonly mesh: THREE.Mesh;
  readonly axis: THREE.Vector3;
  readonly speed: number;
  readonly base: THREE.Quaternion;
};

type Animation = SampledAnimation | SpinAnimation;

function vector(point: Vec3): THREE.Vector3 {
  return new THREE.Vector3(...point);
}

function parseFiniteNumbers(
  value: number | readonly number[] | undefined,
  count: number,
  name: string,
): readonly number[] {
  if (!Array.isArray(value) || value.length !== count || value.some((n: number): boolean => !Number.isFinite(n))) {
    throw new Error(`${name} must contain ${count} finite numbers`);
  }
  return value;
}

function parseFiniteNumber(value: number | readonly number[] | undefined, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${name} must be a finite number`);
  return value;
}

function roleMaterial(role: Role): MaterialRecord {
  return { role, kind: "legacy" };
}

function transform(position: Vec3, rotation: Vec3 = [0, 0, 0]): TransformRecord {
  let q: THREE.Quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation));
  return { position, quaternion: [q.x, q.y, q.z, q.w], scale: [1, 1, 1] };
}

export class Kit implements SceneKit {
  readonly scene: THREE.Scene = new THREE.Scene();
  /** The gradient sky dome for N64 and Dreamcast; PSX uses a flat background color. */
  readonly sky?: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly nodes: THREE.Mesh[] = [];
  private readonly geometries: Set<THREE.BufferGeometry> = new Set<THREE.BufferGeometry>();
  private readonly materials: Map<string, THREE.Material> = new Map<string, THREE.Material>();
  private readonly textures: Set<THREE.Texture> = new Set<THREE.Texture>();
  private readonly roleTextures: Map<string, THREE.DataTexture> = new Map<string, THREE.DataTexture>();
  private readonly animations: Animation[] = [];
  private isDisposed: boolean = false;

  constructor(
    readonly console: Console,
    readonly definition: SceneDefinition,
    private readonly onTextureReady?: () => void,
    private readonly onTextureError?: (error: unknown) => void,
  ) {
    this.scene.background = new THREE.Color(definition.palette.sky);
    const [nearScale, farScale]: readonly [number, number] = fogScale[console];
    this.scene.fog = new THREE.Fog(definition.palette.fog, definition.fog[0] * nearScale, definition.fog[1] * farScale);
    if (console !== "psx") {
      this.sky = makeConsoleSky(console, definition.palette);
      this.scene.add(this.sky);
    }
    this.scene.add(new THREE.AmbientLight(0xc3d8ef, 1.15));
    let sun: THREE.DirectionalLight = new THREE.DirectionalLight(0xffedca, 1.9);
    sun.position.set(24, 60, 18);
    this.scene.add(sun);
  }

  private material(spec: MaterialRecord, vertexColors: boolean, hasUv: boolean): THREE.Material {
    const color: string =
      spec.color ?? (spec.kind === "cutout" && spec.texture ? "#ffffff" : this.definition.palette[spec.role ?? "body"]);
    if (!color) throw new Error(`Unknown material role: ${spec.role ?? "body"}`);
    const opacity: number = spec.opacity ?? 1;
    const key: string = JSON.stringify([spec.kind, color, opacity, spec.texture, spec.role, vertexColors, hasUv]);
    let cached: THREE.Material | undefined = this.materials.get(key);
    if (cached) return cached;
    if (this.console === "psx" && spec.kind === "legacy") {
      let material: THREE.ShaderMaterial = makePsxMaterial(
        this.definition,
        spec.role ?? "body",
        color,
        this.roleTexture(color),
        vertexColors,
      );
      this.materials.set(key, material);
      return material;
    }
    if (
      this.console !== "psx" &&
      (spec.kind === "legacy" || spec.kind === "painted") &&
      !spec.texture &&
      opacity === 1
    ) {
      let material: THREE.ShaderMaterial = makeConsoleMaterial(
        this.console,
        this.definition,
        spec.role ?? "body",
        color,
        this.roleTexture(color),
        { cap: spec.kind === "legacy" && vertexColors, vertexColors: spec.kind === "painted" && vertexColors },
      );
      this.materials.set(key, material);
      return material;
    }
    const isTransparent: boolean = opacity < 1 || spec.kind === "card";
    let options: THREE.MeshLambertMaterialParameters = {
      color: vertexColors && spec.kind !== "painted" ? 0xffffff : color,
      side: THREE.DoubleSide,
      transparent: isTransparent,
      opacity,
      depthWrite: !isTransparent,
      alphaTest: spec.kind === "cutout" ? 0.5 : 0,
      vertexColors,
    };
    if (spec.kind === "painted") {
      if (spec.role === "light" || spec.role === "accent") {
        options.emissive = vertexColors ? 0x666666 : color;
        options.emissiveIntensity = spec.role === "light" ? 0.42 : 0.24;
      }
      if (hasUv && !vertexColors && !spec.texture) options.map = this.roleTexture(color);
    }
    if (spec.texture && hasUv) {
      let texture: THREE.Texture = new THREE.TextureLoader().load(
        spec.texture,
        (): void => this.onTextureReady?.(),
        undefined,
        (error: unknown): void => this.onTextureError?.(error),
      );
      texture.colorSpace = THREE.SRGBColorSpace;
      const isSmooth: boolean = this.console === "dreamcast";
      texture.magFilter = isSmooth ? THREE.LinearFilter : THREE.NearestFilter;
      texture.minFilter = isSmooth ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
      texture.generateMipmaps = isSmooth;
      this.textures.add(texture);
      options.map = texture;
    }
    let material: THREE.Material =
      spec.kind === "card" || spec.kind === "cutout"
        ? new THREE.MeshBasicMaterial(options)
        : new THREE.MeshLambertMaterial({ ...options, flatShading: true });
    this.materials.set(key, material);
    return material;
  }

  private roleTexture(color: string): THREE.DataTexture {
    const key: string = roleTextureKey(this.console, color);
    let existing: THREE.DataTexture | undefined = this.roleTextures.get(key);
    if (existing) return existing;
    let texture: THREE.DataTexture = makeRoleTexture(this.console, color);
    this.textures.add(texture);
    this.roleTextures.set(key, texture);
    return texture;
  }

  /** PSX keeps authored radial segments; the other consoles add detail. */
  private radialSegments(segments: number): number {
    const multiplier: number = detail[this.console].segments;
    return multiplier === 1 ? segments : Math.max(3, Math.ceil(segments * multiplier));
  }

  private put(
    geometry: THREE.BufferGeometry,
    record: {
      readonly transform: TransformRecord;
      readonly visible?: boolean;
      readonly material: MaterialRecord;
      readonly motion?: MotionRecord;
    },
    vertexColors: boolean = false,
  ): SceneNode {
    const hasUv: boolean = geometry.hasAttribute("uv");
    let mesh: THREE.Mesh = new THREE.Mesh(geometry, this.material(record.material, vertexColors, hasUv));
    const pose: TransformRecord = record.transform;
    mesh.position.set(...pose.position);
    mesh.quaternion.set(...pose.quaternion);
    mesh.scale.set(...pose.scale);
    mesh.visible = record.visible ?? true;
    this.scene.add(mesh);
    this.geometries.add(geometry);
    const handle: SceneNode = { id: this.nodes.length };
    this.nodes.push(mesh);
    if (record.motion) this.animations.push({ kind: "sampled", mesh, samples: record.motion });
    return handle;
  }

  addPrimitive(record: PrimitiveRecord): SceneNode {
    const args: PrimitiveRecord["args"] = record.args;
    let geometry: THREE.BufferGeometry;
    switch (record.kind) {
      case "box": {
        const size: readonly number[] = parseFiniteNumbers(args[0], 3, "box size");
        geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
        break;
      }
      case "cylinder": {
        const bottom: number = parseFiniteNumber(args[0], "bottom radius");
        const top: number = parseFiniteNumber(args[1], "top radius");
        const height: number = parseFiniteNumber(args[2], "cylinder height");
        const segments: number = parseFiniteNumber(args[3], "cylinder segments");
        geometry = new THREE.CylinderGeometry(top, bottom, height, this.radialSegments(segments), 1);
        break;
      }
      case "sphere": {
        const radius: number = parseFiniteNumber(args[0], "sphere radius");
        const rings: number = parseFiniteNumber(args[1], "sphere rings");
        const segments: number = parseFiniteNumber(args[2], "sphere segments");
        geometry = new THREE.SphereGeometry(
          radius,
          this.radialSegments(segments),
          rings + detail[this.console].sphereRings,
        );
        break;
      }
      case "torus": {
        const inner: number = parseFiniteNumber(args[0], "torus inner radius");
        const outer: number = parseFiniteNumber(args[1], "torus outer radius");
        const rings: number = parseFiniteNumber(args[2], "torus rings");
        const segments: number = parseFiniteNumber(args[3], "torus segments");
        geometry = new THREE.TorusGeometry(
          (inner + outer) / 2,
          (outer - inner) / 2,
          Math.max(rings, detail[this.console].torusRings),
          Math.max(segments, detail[this.console].torusSegments),
        );
        break;
      }
      case "quad": {
        const size: readonly number[] = parseFiniteNumbers(args[0], 2, "quad size");
        geometry = new THREE.PlaneGeometry(size[0], size[1]);
        break;
      }
      default:
        throw new Error(`Unknown primitive kind: ${String(record.kind)}`);
    }
    return this.put(geometry, record);
  }

  addMesh(record: MeshRecord): SceneNode {
    if (record.positions.length < 9 || record.positions.length % 3 !== 0) {
      throw new Error("Mesh positions must contain at least one triangle");
    }
    if (record.normals?.length && record.normals.length !== record.positions.length) {
      throw new Error("Mesh normals must match positions");
    }
    if (record.uvs?.length && record.uvs.length !== (record.positions.length / 3) * 2) {
      throw new Error("Mesh UVs must match positions");
    }
    if (record.colors?.length && record.colors.length !== (record.positions.length / 3) * 4) {
      throw new Error("Mesh colors must have four channels per vertex");
    }
    if (
      record.indices &&
      (record.indices.length % 3 !== 0 ||
        record.indices.some((index: number): boolean => index < 0 || index >= record.positions.length / 3))
    ) {
      throw new Error("Mesh indices must reference triangles within the vertex array");
    }
    let geometry: THREE.BufferGeometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(record.positions, 3));
    if (record.indices?.length) geometry.setIndex([...record.indices]);
    if (record.normals?.length === record.positions.length) {
      geometry.setAttribute("normal", new THREE.Float32BufferAttribute(record.normals, 3));
    } else {
      geometry.computeVertexNormals();
    }
    if (record.uvs?.length === (record.positions.length / 3) * 2) {
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(record.uvs, 2));
    }
    const vertexColors: boolean = record.colors?.length === (record.positions.length / 3) * 4;
    if (vertexColors && record.colors) {
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(record.colors, 4));
    }
    return this.put(geometry, record, vertexColors);
  }

  box({
    position,
    size,
    material,
    rotation,
  }: {
    readonly position: Vec3;
    readonly size: Vec3;
    readonly material: Role;
    readonly rotation?: Vec3;
  }): SceneNode {
    return this.addPrimitive({
      kind: "box",
      args: [[...size]],
      transform: transform(position, rotation),
      material: roleMaterial(material),
    });
  }

  cylinder({
    position,
    radius,
    height,
    material,
    segments = 8,
    topRadius = radius,
  }: {
    readonly position: Vec3;
    readonly radius: number;
    readonly height: number;
    readonly material: Role;
    readonly segments?: number;
    readonly topRadius?: number;
  }): SceneNode {
    return this.addPrimitive({
      kind: "cylinder",
      args: [radius, topRadius, height, segments],
      transform: transform(position),
      material: roleMaterial(material),
    });
  }

  sphere({
    position,
    radius,
    material,
    rings = 4,
    segments = 8,
  }: {
    readonly position: Vec3;
    readonly radius: number;
    readonly material: Role;
    readonly rings?: number;
    readonly segments?: number;
  }): SceneNode {
    return this.addPrimitive({
      kind: "sphere",
      args: [radius, rings, segments],
      transform: transform(position),
      material: roleMaterial(material),
    });
  }

  torus({
    position,
    inner,
    outer,
    material,
    rotation,
  }: {
    readonly position: Vec3;
    readonly inner: number;
    readonly outer: number;
    readonly material: Role;
    readonly rotation?: Vec3;
  }): SceneNode {
    return this.addPrimitive({
      kind: "torus",
      args: [inner, outer, 4, 16],
      transform: transform(position, rotation),
      material: roleMaterial(material),
    });
  }

  beam({
    from,
    to,
    width,
    material,
  }: {
    readonly from: Vec3;
    readonly to: Vec3;
    readonly width: number;
    readonly material: Role;
  }): SceneNode {
    let start: THREE.Vector3 = vector(from);
    let end: THREE.Vector3 = vector(to);
    const length: number = start.distanceTo(end);
    if (length < 0.001) throw new Error("Zero-length beam");
    let center: THREE.Vector3 = start.clone().add(end).multiplyScalar(0.5);
    let quaternion: THREE.Quaternion = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      end.sub(start).normalize(),
    );
    return this.addPrimitive({
      kind: "box",
      args: [[width, length, width]],
      transform: {
        position: [center.x, center.y, center.z],
        quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
        scale: [1, 1, 1],
      },
      material: roleMaterial(material),
    });
  }

  island({
    position,
    radius,
    height = 1,
    depth = 1,
    phase = [0, 0],
  }: {
    readonly position: Vec3;
    readonly radius: number;
    readonly height?: number;
    readonly depth?: number;
    readonly phase?: Vec2;
  }): SceneNode {
    let edge: Vec3[] = [];
    function top(x: number, z: number, ratio: number): number {
      return (
        (1.5 * (1 - ratio * ratio) + 0.45 * Math.sin(x * 0.52 + phase[0]) * Math.cos(z * 0.47 + phase[1])) * height
      );
    }
    const sectors: number = detail[this.console].islandSectors;
    for (let i: number = 0; i < sectors; i++) {
      const angle: number = (i * Math.PI * 2) / sectors;
      const r: number = radius * (1 + 0.07 * Math.sin(3 * angle + phase[0]) + 0.045 * Math.sin(5 * angle + phase[1]));
      const x: number = Math.cos(angle) * r;
      const z: number = Math.sin(angle) * r;
      edge.push([x, top(x, z, 1), z]);
    }
    let positions: number[] = [];
    let uvs: number[] = [];
    function triangle(a: Vec3, b: Vec3, c: Vec3): void {
      for (const p of [a, b, c]) {
        positions.push(...p);
        uvs.push(p[0] / 8, p[2] / 8);
      }
    }
    const rings: readonly number[] = detail[this.console].islandRings;
    for (let i: number = 0; i < edge.length; i++) {
      const a: Vec3 | undefined = edge[i];
      const b: Vec3 | undefined = edge[(i + 1) % edge.length];
      if (a === undefined || b === undefined) throw new Error("Island edge index out of range");
      let previousA: Vec3 = [0, 1.25 * height, 0];
      let previousB: Vec3 = previousA;
      for (const ratio of rings) {
        const ringA: Vec3 = [a[0] * ratio, top(a[0] * ratio, a[2] * ratio, ratio), a[2] * ratio];
        const ringB: Vec3 = [b[0] * ratio, top(b[0] * ratio, b[2] * ratio, ratio), b[2] * ratio];
        triangle(previousA, ringA, ringB);
        if (previousA !== previousB) triangle(previousA, ringB, previousB);
        previousA = ringA;
        previousB = ringB;
      }
      triangle(previousA, a, b);
      triangle(previousA, b, previousB);
      const bottomA: Vec3 = [a[0] * 0.18, -radius * depth * 0.72, a[2] * 0.18];
      const bottomB: Vec3 = [b[0] * 0.18, -radius * depth * 0.72, b[2] * 0.18];
      triangle(a, bottomA, b);
      triangle(b, bottomA, bottomB);
    }
    return this.addMesh({ positions, uvs, transform: transform(position), material: roleMaterial("body") });
  }

  ribbonArch({
    position,
    radius,
    width,
    material,
  }: {
    readonly position: Vec3;
    readonly radius: number;
    readonly width: number;
    readonly material: Role;
  }): SceneNode[] {
    let pieces: SceneNode[] = [];
    const count: number = detail[this.console].archPieces;
    for (let i: number = 0; i < count; i++) {
      const a: number = (Math.PI * i) / count;
      const b: number = (Math.PI * (i + 1)) / count;
      pieces.push(
        this.beam({
          from: [position[0] + Math.cos(a) * radius, position[1] + Math.sin(a) * radius, position[2]],
          to: [position[0] + Math.cos(b) * radius, position[1] + Math.sin(b) * radius, position[2]],
          width,
          material,
        }),
      );
    }
    return pieces;
  }

  rotate(node: SceneNode, { axis, speed }: { readonly axis: Vec3; readonly speed: number }): void {
    let mesh: THREE.Mesh | undefined = this.nodes[node.id];
    if (!mesh) throw new Error("Scene node belongs to a different or disposed kit");
    this.animations.push({ kind: "spin", mesh, axis: vector(axis).normalize(), speed, base: mesh.quaternion.clone() });
  }

  setTime(seconds: number): void {
    const sampleTime: number = 8 - Math.abs((((seconds % 16) + 16) % 16) - 8);
    for (const animation of this.animations) {
      switch (animation.kind) {
        case "sampled": {
          const samples: MotionRecord = animation.samples;
          if (samples.times.length === 0) continue;
          let right: number = samples.times.findIndex((time: number): boolean => time >= sampleTime);
          if (right < 0) right = samples.times.length - 1;
          const left: number = Math.max(0, right - 1);
          const rightTime: number | undefined = samples.times[right];
          const leftTime: number | undefined = samples.times[left];
          if (rightTime === undefined || leftTime === undefined) continue;
          const span: number = rightTime - leftTime;
          const blend: number = span > 0 ? (sampleTime - leftTime) / span : 0;
          const a: Vec3 | undefined = samples.positions[left];
          const b: Vec3 | undefined = samples.positions[right];
          if (a && b) animation.mesh.position.copy(vector(a).lerp(vector(b), blend));
          const qa: Quat | undefined = samples.quaternions[left];
          const qb: Quat | undefined = samples.quaternions[right];
          if (qa && qb)
            animation.mesh.quaternion.copy(new THREE.Quaternion(...qa).slerp(new THREE.Quaternion(...qb), blend));
          const sa: Vec3 | undefined = samples.scales[left];
          const sb: Vec3 | undefined = samples.scales[right];
          if (sa && sb) animation.mesh.scale.copy(vector(sa).lerp(vector(sb), blend));
          animation.mesh.visible = samples.visible[left] ?? true;
          break;
        }
        case "spin":
          animation.mesh.quaternion
            .copy(animation.base)
            .premultiply(new THREE.Quaternion().setFromAxisAngle(animation.axis, seconds * animation.speed));
          break;
        default:
          assertNever(animation);
      }
    }
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.scene.remove(...this.nodes);
    if (this.sky) {
      this.scene.remove(this.sky);
      this.sky.geometry.dispose();
      this.sky.material.dispose();
    }
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials.values()) material.dispose();
    for (const texture of this.textures) texture.dispose();
    this.geometries.clear();
    this.materials.clear();
    this.textures.clear();
    this.roleTextures.clear();
    this.nodes.length = 0;
    this.animations.length = 0;
  }
}
