import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { TestContext } from "node:test";
import type * as RetroGameBackgrounds from "@uppercut-labs/retro-game-backgrounds";
import type {
  CameraPath,
  CameraShot,
  Console,
  SceneDefinition,
  SceneKit,
  SceneNode,
} from "@uppercut-labs/retro-game-backgrounds";

type CapturedKit = Readonly<{
  kit: SceneKit;
  geometry: readonly string[];
  records: readonly Record<string, unknown>[];
}>;

const PACKAGE_NAME: string = "@uppercut-labs/retro-game-backgrounds";
const CONSOLES: readonly Console[] = ["dreamcast", "n64", "psx"];
const CAMERA_SHOTS: readonly CameraShot[] = ["survey", "detail"];
const CAMERA_POINTS: readonly ("from" | "to" | "target_from" | "target_to")[] = [
  "from",
  "to",
  "target_from",
  "target_to",
];
const MOTION_TRACKS: readonly ("positions" | "quaternions" | "scales" | "visible")[] = [
  "positions",
  "quaternions",
  "scales",
  "visible",
];
const SLUGS: readonly string[] = [
  "atlas-of-little-worlds",
  "black-ocean-causeway",
  "cassette-cathedral",
  "clockwork-tidelocks",
  "coilwell-descent",
  "copper-fungal-mesa",
  "coral-signal-trench",
  "counterweight-monastery",
  "flooded-arcade",
  "fossil-sail-harbor",
  "inverted-orchard",
  "kilnstep-foundry",
  "kitebone-viaduct",
  "lantern-moth-cloister",
  "midnight-platform-09",
  "moonseed-conservatory",
  "neon-drift-interchange",
  "ochre-relay-ruins",
  "paper-moon-parade",
  "pocket-planet-orchard",
  "prism-quarry",
  "radio-observatory",
  "signal-freightyard",
  "tape-terraces",
  "vector-dojo-showdown",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumberList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item: unknown): boolean => typeof item === "number");
}

function isVec3(value: unknown): boolean {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

/** Loads a built-in scene through the package's public scene subpath. */
async function importScene(slug: string): Promise<SceneDefinition> {
  // The specifier is dynamic, so the checker cannot see the scene module's declared type.
  const module: { readonly default: SceneDefinition } = await import(`${PACKAGE_NAME}/scenes/${slug}`);
  return module.default;
}

/** The material of a captured record, when it has one. */
function materialOf(record: Record<string, unknown>): Record<string, unknown> | undefined {
  const material: unknown = record["material"];
  return isRecord(material) ? material : undefined;
}

/** A SceneKit stand-in that checks and records every call a scene makes. */
function captureKit(slug: string): CapturedKit {
  let nextId: number = 0;
  let geometry: string[] = [];
  let records: Record<string, unknown>[] = [];

  function node(): SceneNode {
    return { id: ++nextId };
  }

  function add(method: string, record: unknown): SceneNode {
    assert.ok(isRecord(record), `${slug}: ${method} requires a record`);
    if (method === "addMesh") {
      const positions: unknown = record["positions"];
      assert.ok(isNumberList(positions), `${slug}: mesh needs positions`);
      assert.ok(positions.length >= 9, `${slug}: mesh needs at least one triangle`);
      assert.equal(positions.length % 3, 0, `${slug}: mesh positions must be xyz triples`);
      assert.ok(Number.isFinite(positions[0]));
      assert.ok(Number.isFinite(positions.at(-1)));
      const normals: unknown = record["normals"];
      const uvs: unknown = record["uvs"];
      const colors: unknown = record["colors"];
      if (Array.isArray(normals) && normals.length) assert.equal(normals.length, positions.length);
      if (Array.isArray(uvs) && uvs.length) assert.equal(uvs.length, (positions.length / 3) * 2);
      if (Array.isArray(colors) && colors.length) assert.equal(colors.length, (positions.length / 3) * 4);
      assert.ok(record["material"], `${slug}: mesh needs a material`);
    }
    if (method === "addPrimitive") {
      assert.ok(record["kind"], `${slug}: primitive needs a kind`);
      assert.ok(record["material"], `${slug}: primitive needs a material`);
    }
    const motion: unknown = record["motion"];
    if (motion) {
      assert.ok(isRecord(motion), `${slug}: motion must be a record`);
      const times: unknown = motion["times"];
      assert.ok(isNumberList(times), `${slug}: motion needs sample times`);
      const count: number = times.length;
      assert.ok(count > 0, `${slug}: motion needs samples`);
      for (const field of MOTION_TRACKS) {
        const track: unknown = motion[field];
        assert.ok(Array.isArray(track), `${slug}: motion.${field} must be a list`);
        assert.equal(track.length, count, `${slug}: motion.${field} sample count`);
      }
      for (let i: number = 1; i < count; i++) {
        const current: number | undefined = times[i];
        const previous: number | undefined = times[i - 1];
        assert.ok(
          current !== undefined && previous !== undefined && current > previous,
          `${slug}: motion times must increase`,
        );
      }
    }
    geometry.push(method);
    records.push(record);
    return node();
  }

  const kit: SceneKit = {
    addMesh: (record: unknown): SceneNode => add("addMesh", record),
    addPrimitive: (record: unknown): SceneNode => add("addPrimitive", record),
    box: (record: unknown): SceneNode => add("box", record),
    cylinder: (record: unknown): SceneNode => add("cylinder", record),
    sphere: (record: unknown): SceneNode => add("sphere", record),
    torus: (record: unknown): SceneNode => add("torus", record),
    beam: (record: unknown): SceneNode => add("beam", record),
    island: (record: unknown): SceneNode => add("island", record),
    ribbonArch: (record: unknown): SceneNode[] => [add("ribbonArch", record)],
    rotate: (target: unknown, options: unknown): void => {
      assert.ok(isRecord(target) && typeof target["id"] === "number", `${slug}: rotation needs a scene node`);
      assert.ok(isRecord(options) && isVec3(options["axis"]), `${slug}: rotation needs a finite axis`);
      assert.ok(Number.isFinite(options["speed"]), `${slug}: rotation needs a finite speed`);
    },
  };
  return { kit, geometry, records };
}

await test("package exposes its browser API and wildcard scene subpaths", async (): Promise<void> => {
  const manifest: unknown = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(isRecord(manifest), "package.json must be an object");
  assert.equal(manifest["name"], PACKAGE_NAME);
  const exportMap: unknown = manifest["exports"];
  assert.ok(isRecord(exportMap), "package.json must have an exports map");
  for (const subpath of [".", "./element", "./scenes/*"]) {
    const target: unknown = exportMap[subpath];
    assert.ok(isRecord(target) && target["import"], `package.json must export ${subpath}`);
  }
  const dependencies: unknown = manifest["dependencies"];
  assert.ok(isRecord(dependencies), "package.json must list dependencies");
  assert.deepEqual(Object.keys(dependencies), ["three"], "the package must stand alone");
  const root: typeof RetroGameBackgrounds = await import("@uppercut-labs/retro-game-backgrounds");
  assert.equal(typeof root.createBackground, "function");
  assert.equal(typeof root.defineScene, "function");
  assert.equal(root.defaultConsole, "dreamcast");
  assert.deepEqual([...root.consoles], CONSOLES);
  assert.deepEqual([...root.sceneIds], SLUGS);
  assert.ok(root.isConsole("n64") && !root.isConsole("saturn"));
  assert.equal(root.errorEvent, "retro-game-background-error");
});

await test("scene-ids.json lists the same scenes as the package", async (): Promise<void> => {
  const ids: unknown = JSON.parse(await readFile(new URL("../scene-ids.json", import.meta.url), "utf8"));
  assert.deepEqual(ids, SLUGS);
});

await test("all 25 individually exported scenes have metadata and build geometry", async (t: TestContext): Promise<void> => {
  assert.equal(SLUGS.length, 25);
  assert.equal(new Set(SLUGS).size, 25);
  for (const slug of SLUGS) {
    await t.test(slug, async (): Promise<void> => {
      const scene: SceneDefinition = await importScene(slug);
      assert.ok(scene, `${slug}: missing default scene export`);
      assert.equal(scene.id, slug);
      for (const look of CONSOLES) {
        assert.ok(
          scene.posters?.[look]?.startsWith("data:image/webp;base64,UklGR"),
          `${slug}: missing ${look} WebP poster`,
        );
      }
      assert.equal(
        new Set(CONSOLES.map((look: Console): string | undefined => scene.posters?.[look])).size,
        3,
        `${slug}: consoles share a poster`,
      );
      assert.equal(scene.poster, undefined, `${slug}: built-in scenes use per-console posters`);
      assert.ok(typeof scene.title === "string" && scene.title.length > 0);
      assert.ok(scene.palette && typeof scene.palette.sky === "string");
      assert.ok(scene.palette && typeof scene.palette.fog === "string");
      assert.ok(Array.isArray(scene.fog) && scene.fog.length === 2);
      assert.ok(scene.fog.every(Number.isFinite));
      assert.ok(scene.fog[0] < scene.fog[1]);
      for (const shot of CAMERA_SHOTS) {
        const camera: CameraPath | undefined = scene.cameras?.[shot];
        assert.ok(camera, `${slug}: missing ${shot} camera`);
        for (const field of CAMERA_POINTS) {
          assert.ok(isVec3(camera[field]), `${slug}: invalid ${shot}.${field}`);
        }
        if (camera.projection === "orthogonal") {
          assert.ok(camera.size !== undefined && Number.isFinite(camera.size) && camera.size > 0);
        } else {
          assert.ok(camera.fov !== undefined && Number.isFinite(camera.fov) && camera.fov > 0);
        }
      }
      assert.equal(typeof scene.build, "function");
      const { kit, geometry }: CapturedKit = captureKit(slug);
      scene.build(kit);
      assert.ok(geometry.length > 0, `${slug}: builder produced no geometry`);
    });
  }
});

await test("camera exceptions survive the port", async (): Promise<void> => {
  const atlas: SceneDefinition = await importScene("atlas-of-little-worlds");
  assert.equal(atlas.cameras.survey.projection, "orthogonal");
  assert.equal(atlas.cameras.survey.size, 37);
  const station: SceneDefinition = await importScene("midnight-platform-09");
  assert.deepEqual(station.cameras.detail.from, station.cameras.detail.to);
  assert.deepEqual(station.cameras.detail.target_from, station.cameras.detail.target_to);
});

await test("experimental scene records include painted surfaces and procedural cutouts", async (): Promise<void> => {
  for (const slug of ["coral-signal-trench", "paper-moon-parade", "ochre-relay-ruins"]) {
    const scene: SceneDefinition = await importScene(slug);
    const { kit, records }: CapturedKit = captureKit(slug);
    scene.build(kit);
    assert.ok(
      records.some((record: Record<string, unknown>): boolean => materialOf(record)?.["kind"] === "painted"),
      `${slug}: missing painted surfaces`,
    );
    assert.ok(
      records.some((record: Record<string, unknown>): boolean => materialOf(record)?.["kind"] === "card"),
      `${slug}: missing depth cards`,
    );
    if (slug !== "ochre-relay-ruins") {
      assert.ok(
        records.some((record: Record<string, unknown>): boolean => {
          const material: Record<string, unknown> | undefined = materialOf(record);
          const texture: unknown = material?.["texture"];
          return (
            material?.["kind"] === "cutout" &&
            typeof texture === "string" &&
            texture.startsWith("data:image/png;base64,")
          );
        }),
        `${slug}: missing procedural cutout texture`,
      );
    }
  }
});

await test("scene definition rejects invalid IDs and missing cameras", async (): Promise<void> => {
  const { defineScene }: typeof RetroGameBackgrounds = await import("@uppercut-labs/retro-game-backgrounds");
  const scene: SceneDefinition = await importScene("tape-terraces");
  assert.throws((): void => {
    defineScene({ ...scene, id: "Invalid ID" });
  }, /Invalid scene id/);
  assert.throws((): void => {
    // @ts-expect-error The test leaves out the detail camera on purpose.
    defineScene({ ...scene, cameras: { survey: scene.cameras.survey } });
  }, /no detail camera/);
});
