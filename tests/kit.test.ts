import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { Kit } from "../dist/kit.js";
import { makeCompositeMaterial } from "../dist/composite.js";
import clockworkTidelocks from "@uppercut-labs/retro-game-backgrounds/scenes/clockwork-tidelocks";
import tapeTerraces from "@uppercut-labs/retro-game-backgrounds/scenes/tape-terraces";
import type { Console, SceneNode } from "@uppercut-labs/retro-game-backgrounds";

type Pose = Readonly<{
  position: number[];
  quaternion: number[];
  scale: number[];
  visible: boolean;
}>;

const CONSOLES: readonly Console[] = ["dreamcast", "n64", "psx"];

/** The kit's scene meshes, without the sky dome. */
function meshes(kit: Kit): THREE.Mesh[] {
  return kit.scene.children.filter(
    (child: THREE.Object3D): child is THREE.Mesh => child instanceof THREE.Mesh && child !== kit.sky,
  );
}

function poseSnapshot(kit: Kit): Pose[] {
  return meshes(kit).map((mesh: THREE.Mesh): Pose => ({
    position: mesh.position.toArray(),
    quaternion: mesh.quaternion.toArray(),
    scale: mesh.scale.toArray(),
    visible: mesh.visible,
  }));
}

function triangles(kit: Kit): number {
  return meshes(kit).reduce((sum: number, mesh: THREE.Mesh): number => {
    const geometry: THREE.BufferGeometry = mesh.geometry;
    return sum + (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;
  }, 0);
}

function buildTapeTerraces(look: Console): Kit {
  let kit: Kit = new Kit(look, tapeTerraces);
  tapeTerraces.build(kit);
  return kit;
}

for (const look of CONSOLES) {
  await test(`${look}: absolute-time motion replays and kit resources dispose`, (): void => {
    let kit: Kit = new Kit(look, clockworkTidelocks);
    clockworkTidelocks.build(kit);
    assert.ok(meshes(kit).length > 0);

    let geometryDisposals: number = 0;
    let firstMesh: THREE.Mesh | undefined = meshes(kit)[0];
    assert.ok(firstMesh, "the scene should build at least one mesh");
    firstMesh.geometry.addEventListener("dispose", (): void => {
      geometryDisposals++;
    });

    kit.setTime(0);
    const start: Pose[] = poseSnapshot(kit);
    kit.setTime(4);
    assert.notDeepEqual(poseSnapshot(kit), start, "the paddlewheels should move");
    kit.setTime(0);
    assert.deepEqual(poseSnapshot(kit), start, "seeking backward must restore the exact pose");

    kit.dispose();
    assert.equal(geometryDisposals, 1);
  });
}

await test("each console builds the same nodes with its own surface treatment", (): void => {
  let kits: Readonly<Record<Console, Kit>> = {
    dreamcast: buildTapeTerraces("dreamcast"),
    n64: buildTapeTerraces("n64"),
    psx: buildTapeTerraces("psx"),
  };
  const counts: number[] = CONSOLES.map((look: Console): number => meshes(kits[look]).length);
  assert.equal(new Set(counts).size, 1, `node counts differ: ${counts.join(", ")}`);

  assert.equal(kits.psx.sky, undefined, "PSX uses a flat background color");
  assert.ok(kits.n64.sky && kits.dreamcast.sky, "N64 and Dreamcast draw a sky dome");
  const [psxFog, n64Fog, dreamcastFog]: readonly (THREE.Fog | THREE.FogExp2 | null)[] = [
    kits.psx.scene.fog,
    kits.n64.scene.fog,
    kits.dreamcast.scene.fog,
  ];
  assert.ok(
    psxFog instanceof THREE.Fog && n64Fog instanceof THREE.Fog && dreamcastFog instanceof THREE.Fog,
    "every console uses linear fog",
  );
  assert.equal(psxFog.near, tapeTerraces.fog[0], "PSX keeps authored fog");
  assert.ok(n64Fog.far < psxFog.far && psxFog.far < dreamcastFog.far);

  const detail: number[] = CONSOLES.map((look: Console): number => triangles(kits[look]));
  assert.ok(
    triangles(kits.dreamcast) > triangles(kits.n64) && triangles(kits.n64) > triangles(kits.psx),
    `expected Dreamcast > N64 > PSX triangle counts, got ${detail.join(", ")}`,
  );
  for (const kit of Object.values(kits)) kit.dispose();
});

await test("PSX keeps the authored primitive tessellation", (): void => {
  let kit: Kit = new Kit("psx", tapeTerraces);
  const node: SceneNode = kit.addPrimitive({
    kind: "cylinder",
    args: [1, 1, 2, 5],
    transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
    material: { kind: "legacy", role: "metal" },
  });
  let cylinder: THREE.Mesh | undefined = meshes(kit)[node.id];
  assert.ok(cylinder?.geometry instanceof THREE.CylinderGeometry, "the node should be a cylinder");
  assert.equal(cylinder.geometry.parameters.radialSegments, 5);
  kit.dispose();
  let dreamcast: Kit = new Kit("dreamcast", tapeTerraces);
  dreamcast.addPrimitive({
    kind: "cylinder",
    args: [1, 1, 2, 5],
    transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
    material: { kind: "legacy", role: "metal" },
  });
  let dreamcastCylinder: THREE.Mesh | undefined = meshes(dreamcast)[0];
  assert.ok(dreamcastCylinder?.geometry instanceof THREE.CylinderGeometry, "the node should be a cylinder");
  assert.equal(dreamcastCylinder.geometry.parameters.radialSegments, 10);
  dreamcast.dispose();
});

await test("composite pass matches the console", (): void => {
  let texture: THREE.Texture = new THREE.Texture();
  assert.equal(makeCompositeMaterial("psx", texture).uniforms["psx"]?.value, 1);
  assert.equal(makeCompositeMaterial("psx", texture, true).uniforms["psx"]?.value, 0);
  assert.match(makeCompositeMaterial("n64", texture).fragmentShader, /videoInterface/);
  assert.match(makeCompositeMaterial("dreamcast", texture).fragmentShader, /31\.0, 63\.0, 31\.0/);
  assert.throws((): void => {
    // @ts-expect-error The test passes a console the package does not support, on purpose.
    makeCompositeMaterial("saturn", texture);
  }, /Unknown console/);
});
