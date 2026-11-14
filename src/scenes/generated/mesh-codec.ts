// Decodes the packed meshes that the scene exporter writes into the scene modules beside
// this file. The exporter imports this module but does not generate it; edit it here.
import type { MeshRecord } from "../../scene.js";

type Quantized = {
  readonly data: string;
  readonly min: readonly number[];
  readonly scale: readonly number[];
};

type PackedIndices = {
  readonly data: string;
  readonly width: number;
};

type PackedGeometry = {
  readonly positions: Quantized;
  readonly normals: string;
  readonly uvs: Quantized;
  readonly colors: string;
  readonly indices: PackedIndices;
};

type PackedMesh = Omit<MeshRecord, "positions" | "normals" | "uvs" | "colors" | "indices"> & {
  readonly packed: PackedGeometry;
};

function bytes(encoded: string): Uint8Array {
  const binary: string = atob(encoded);
  let result: Uint8Array = new Uint8Array(binary.length);
  for (let i: number = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
  return result;
}

function quantized(source: Quantized): number[] {
  const data: Uint8Array = bytes(source.data);
  let view: DataView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const channels: number = source.min.length;
  if (source.scale.length !== channels) throw new Error("Packed mesh scale and min channel counts differ");
  let values: number[] = new Array<number>(data.length / 2);
  for (let i: number = 0; i < values.length; i++) {
    const channel: number = i % channels;
    const min: number | undefined = source.min[channel];
    const scale: number | undefined = source.scale[channel];
    if (min === undefined || scale === undefined) throw new Error("Packed mesh channel out of range");
    values[i] = min + view.getUint16(i * 2, true) * scale;
  }
  return values;
}

function unitBytes(encoded: string, signed: boolean): number[] {
  return Array.from(bytes(encoded), (byte: number): number => (signed ? byte / 127.5 - 1 : byte / 255));
}

function indices(source: PackedIndices): number[] {
  const data: Uint8Array = bytes(source.data);
  let view: DataView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let values: number[] = new Array<number>(data.length / source.width);
  for (let i: number = 0; i < values.length; i++) {
    values[i] = source.width === 2 ? view.getUint16(i * 2, true) : view.getUint32(i * 4, true);
  }
  return values;
}

export function decodeMesh(source: PackedMesh): MeshRecord {
  const { packed, ...record }: PackedMesh = source;
  return {
    ...record,
    positions: quantized(packed.positions),
    normals: unitBytes(packed.normals, true),
    uvs: quantized(packed.uvs),
    colors: unitBytes(packed.colors, false),
    indices: indices(packed.indices),
  };
}
