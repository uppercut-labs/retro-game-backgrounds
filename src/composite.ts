import * as THREE from "three";
import type { Console } from "./consoles.js";

const vertexShader: string = `
out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const fragmentCommon: string = `
uniform sampler2D sceneTex;
in vec2 vUv;
out vec4 outColor;

const float BAYER[16] = float[16](
  0.0, 8.0, 2.0, 10.0,
  12.0, 4.0, 14.0, 6.0,
  3.0, 11.0, 1.0, 9.0,
  15.0, 7.0, 13.0, 5.0
);

vec3 toDisplay(vec3 color) {
  return mix(
    12.92 * color,
    1.055 * pow(max(color, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), color)
  );
}

float orderedDither(ivec2 pixel) {
  return BAYER[(pixel.y & 3) * 4 + (pixel.x & 3)] / 16.0 - 0.5;
}
`;

const n64FragmentShader: string = `${fragmentCommon}
// Quantize at the world pixel before the video interface resamples it.
vec3 framebuffer(ivec2 pixel, ivec2 size) {
  pixel = clamp(pixel, ivec2(0), size - 1);
  vec3 color = toDisplay(texelFetch(sceneTex, pixel, 0).rgb);
  float dither = orderedDither(pixel);
  return clamp(floor(color * 31.0 + 0.5 + dither), 0.0, 31.0) / 31.0;
}

vec3 videoInterface(ivec2 pixel, ivec2 size) {
  vec3 sum = framebuffer(pixel, size) * 4.0;
  sum += framebuffer(pixel + ivec2(1, 0), size);
  sum += framebuffer(pixel - ivec2(1, 0), size);
  sum += framebuffer(pixel + ivec2(0, 1), size);
  sum += framebuffer(pixel - ivec2(0, 1), size);
  return sum / 8.0;
}

void main() {
  ivec2 size = textureSize(sceneTex, 0);
  vec2 source = vUv * vec2(size) - 0.5;
  ivec2 base = ivec2(floor(source));
  vec2 fraction = fract(source);
  vec3 top = mix(
    videoInterface(base, size),
    videoInterface(base + ivec2(1, 0), size),
    fraction.x
  );
  vec3 bottom = mix(
    videoInterface(base + ivec2(0, 1), size),
    videoInterface(base + ivec2(1, 1), size),
    fraction.x
  );
  outColor = vec4(mix(top, bottom, fraction.y), 1.0);
}`;

const dreamcastFragmentShader: string = `${fragmentCommon}
void main() {
  ivec2 size = textureSize(sceneTex, 0);
  ivec2 pixel = ivec2(clamp(floor(vUv * vec2(size)), vec2(0.0), vec2(size - 1)));
  vec3 color = toDisplay(texelFetch(sceneTex, pixel, 0).rgb);
  float dither = orderedDither(pixel);
  vec3 levels = vec3(31.0, 63.0, 31.0);
  outColor = vec4(clamp(floor(color * levels + 0.5 + dither), vec3(0.0), levels) / levels, 1.0);
}`;

const psxVertexShader: string = `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const psxFragmentShader: string = `uniform sampler2D sceneTex;
uniform float psx;
varying vec2 vUv;
float dither(vec2 p) {
  vec2 c = mod(floor(p), 4.0);
  if (c.y < 1.0) return c.x < 1.0 ? -4.0 : c.x < 2.0 ? 0.0 : c.x < 3.0 ? -3.0 : 1.0;
  if (c.y < 2.0) return c.x < 1.0 ? 2.0 : c.x < 2.0 ? -2.0 : c.x < 3.0 ? 3.0 : -1.0;
  if (c.y < 3.0) return c.x < 1.0 ? -3.0 : c.x < 2.0 ? 1.0 : c.x < 3.0 ? -4.0 : 0.0;
  return c.x < 1.0 ? 3.0 : c.x < 2.0 ? -1.0 : c.x < 3.0 ? 2.0 : -2.0;
}
void main() {
  vec3 color = texture2D(sceneTex, vUv).rgb;
  color = mix(12.92 * color, 1.055 * pow(max(color, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), color));
  if (psx > 0.5) color = floor(clamp(color * 255.0 + dither(gl_FragCoord.xy), 0.0, 255.0) / 8.0) / 31.0;
  gl_FragColor = vec4(color, 1.0);
}`;

/**
 * The full-screen pass that turns the world render into the console's output.
 * PSX scenes with `presentation.composite: "clean"` skip its 15-bit dither.
 */
export function makeCompositeMaterial(
  console: Console,
  sceneTex: THREE.Texture,
  isClean: boolean = false,
): THREE.ShaderMaterial {
  if (console === "psx") {
    return new THREE.ShaderMaterial({
      uniforms: { sceneTex: { value: sceneTex }, psx: { value: isClean ? 0 : 1 } },
      vertexShader: psxVertexShader,
      fragmentShader: psxFragmentShader,
      depthTest: false,
      depthWrite: false,
    });
  }
  if (console !== "n64" && console !== "dreamcast") throw new Error(`Unknown console: ${String(console)}`);
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { sceneTex: { value: sceneTex } },
    vertexShader,
    fragmentShader: console === "n64" ? n64FragmentShader : dreamcastFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
}
