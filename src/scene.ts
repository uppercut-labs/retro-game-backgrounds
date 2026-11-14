import type { Console } from "./consoles.js";

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];
export type Role = "body" | "accent" | "stone" | "metal" | "light" | "water";

export type ScenePalette = Readonly<Record<Role, string>> & {
  readonly sky: string;
  readonly fog: string;
};

export type CameraPath = {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly target_from: Vec3;
  readonly target_to: Vec3;
  readonly fov?: number;
  readonly projection?: "perspective" | "orthogonal";
  readonly size?: number;
};

export type PresentationSpec = {
  readonly internal_size?: Vec2;
  readonly composite?: "psx" | "clean";
  readonly surface?: "legacy" | "painted";
  readonly snap_vertices?: boolean;
  readonly affine_uv?: boolean;
};

export type TransformRecord = {
  readonly position: Vec3;
  readonly quaternion: Quat;
  readonly scale: Vec3;
};

export type MotionRecord = {
  readonly times: readonly number[];
  readonly positions: readonly Vec3[];
  readonly quaternions: readonly Quat[];
  readonly scales: readonly Vec3[];
  readonly visible: readonly boolean[];
};

export type MaterialRecord = {
  readonly role?: Role;
  readonly kind: "legacy" | "painted" | "card" | "cutout";
  readonly color?: string;
  readonly opacity?: number;
  readonly texture?: string;
  readonly blob?: boolean;
};

export type PrimitiveKind = "box" | "cylinder" | "sphere" | "torus" | "quad";

export type PrimitiveRecord = {
  readonly kind: PrimitiveKind;
  readonly args: readonly (number | readonly number[])[];
  readonly transform: TransformRecord;
  readonly visible?: boolean;
  readonly material: MaterialRecord;
  readonly motion?: MotionRecord;
};

export type MeshRecord = {
  readonly kind?: "mesh";
  readonly positions: readonly number[];
  readonly normals?: readonly number[];
  readonly uvs?: readonly number[];
  readonly colors?: readonly number[];
  readonly indices?: readonly number[];
  readonly transform: TransformRecord;
  readonly visible?: boolean;
  readonly material: MaterialRecord;
  readonly motion?: MotionRecord;
};

export type SceneNode = {
  readonly id: number;
};

export interface SceneKit {
  box(options: {
    readonly position: Vec3;
    readonly size: Vec3;
    readonly material: Role;
    readonly rotation?: Vec3;
  }): SceneNode;
  cylinder(options: {
    readonly position: Vec3;
    readonly radius: number;
    readonly height: number;
    readonly material: Role;
    readonly segments?: number;
    readonly topRadius?: number;
  }): SceneNode;
  sphere(options: {
    readonly position: Vec3;
    readonly radius: number;
    readonly material: Role;
    readonly rings?: number;
    readonly segments?: number;
  }): SceneNode;
  torus(options: {
    readonly position: Vec3;
    readonly inner: number;
    readonly outer: number;
    readonly material: Role;
    readonly rotation?: Vec3;
  }): SceneNode;
  beam(options: { readonly from: Vec3; readonly to: Vec3; readonly width: number; readonly material: Role }): SceneNode;
  island(options: {
    readonly position: Vec3;
    readonly radius: number;
    readonly height?: number;
    readonly depth?: number;
    readonly phase?: Vec2;
  }): SceneNode;
  ribbonArch(options: {
    readonly position: Vec3;
    readonly radius: number;
    readonly width: number;
    readonly material: Role;
  }): SceneNode[];
  rotate(node: SceneNode, options: { readonly axis: Vec3; readonly speed: number }): void;
  addPrimitive(record: PrimitiveRecord): SceneNode;
  addMesh(record: MeshRecord): SceneNode;
}

export type SceneDefinition = {
  readonly id: string;
  readonly title: string;
  readonly palette: ScenePalette;
  readonly fog: Vec2;
  readonly cameras: { readonly survey: CameraPath; readonly detail: CameraPath };
  readonly presentation?: PresentationSpec;
  /** Fallback image URL for every console. `posters` takes precedence for a matching console. */
  readonly poster?: string;
  /** Console-specific fallback image URLs. The built-in scenes include all three. */
  readonly posters?: Readonly<Partial<Record<Console, string>>>;
  build(kit: SceneKit): void;
};

export function defineScene<T extends SceneDefinition>(definition: T): T {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(definition.id)) {
    throw new Error(`Invalid scene id: ${definition.id}`);
  }
  for (const shot of ["survey", "detail"] as const) {
    if (!definition.cameras[shot]) throw new Error(`Scene ${definition.id} has no ${shot} camera`);
  }
  return definition;
}
