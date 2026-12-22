# Retro Game Backgrounds

Procedural low-poly worlds for the background of an ordinary website, rendered in the style of the Dreamcast, N64 or PSX. Pick one of 25 scenes and a console look, keep your HTML on top, and use the JavaScript API or the `<retro-game-background>` element on any static host. The canvas is decorative and does not take pointer or keyboard input.

```sh
npm install @uppercut-labs/retro-game-backgrounds
```

This package replaces `@uppercut-labs/ps1-backgrounds`, `@uppercut-labs/n64-backgrounds` and `@uppercut-labs/dreamcast-backgrounds`. All three looks now live in one package and share the same scenes and API.

## Consoles

The `console` option picks how the scene is rendered. Dreamcast is the default because it has the highest resolution and fidelity.

| `console`               | Look                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"dreamcast"` (default) | 640x360 world, mipmapped bilinear textures, specular highlights, smooth per-pixel fog, gradient sky, RGB565 dither                                 |
| `"n64"`                 | 320x180 world, three-point filtered textures, vertex fog, gradient sky, 5-bit dither and a soft video-interface blur, resampled to a larger canvas |
| `"psx"`                 | 384x216-class world (or the scene's authored size), nearest-neighbor textures, flat sky color, 15-bit ordered dither, authored geometry detail     |

The looks are browser approximations, not emulators or native console builds.

## JavaScript

Import `createBackground` and only the scenes you use. Each built-in scene has its own export path.

```ts
import { createBackground } from "@uppercut-labs/retro-game-backgrounds";
import tapeTerraces from "@uppercut-labs/retro-game-backgrounds/scenes/tape-terraces";

const background = createBackground({
  element: "#background",
  scene: tapeTerraces,
  console: "dreamcast", // or "n64" or "psx"; optional
  motion: "ambient",
  quality: "auto",
  camera: "survey",
});

background.setConsole("n64"); // switch looks without reloading the page

// When the view is removed:
background.dispose();
```

`element` may be a CSS selector or an existing element; without one, the background fills the page behind `document.body`. The returned handle exposes `state`, `console`, `canvas`, `setConsole()`, `setMotion()`, `setQuality()` and `dispose()`. Call `dispose()` when your framework or page removes the host. An invalid host, scene or option throws an error that says what was wrong.

Position the host behind your content and give it a real size:

```html
<div id="background" aria-hidden="true"></div>
<main>
  <h1>Your site</h1>
  <a href="/work">See the work</a>
</main>

<style>
  #background {
    position: fixed;
    inset: 0;
    z-index: 0;
    pointer-events: none;
  }
  main {
    position: relative;
    z-index: 1;
    min-height: 100vh;
    color: white;
  }
</style>
```

## Web Component

Import the registration entry once, then pick a built-in scene by ID:

```ts
import "@uppercut-labs/retro-game-backgrounds/element";
```

```html
<retro-game-background
  scene="tape-terraces"
  console="dreamcast"
  motion="ambient"
  quality="auto"
  aria-hidden="true"
></retro-game-background>

<main><h1>Your content</h1></main>

<style>
  retro-game-background {
    position: fixed;
    inset: 0;
    z-index: 0;
    pointer-events: none;
  }
  main {
    position: relative;
    z-index: 1;
    min-height: 100vh;
    color: white;
  }
</style>
```

The element accepts `scene`, `console` (`dreamcast`, `n64`, `psx`), `camera` (`survey`, `detail`), `motion` and `quality`. Changing `console`, `motion` or `quality` updates the running background; changing `scene` or `camera` loads it again. Problems appear as a `data-error` attribute and a `retro-game-background-error` event, which clear on `retro-game-background-restored`. The live handle is available as `element.handle` once the scene has loaded.

Bundle the import with your site's toolchain. A browser can't resolve the package's bare imports from an unbundled local HTML file.

## Motion, quality and fallback

- `motion: "ambient"` is the default slow camera drift. `"fixed"` holds the authored framing, `"cinematic"` follows the scene's camera path, and `"still"` renders one stable frame.
- `quality: "auto"` is the default and drops to a lighter profile on slow devices. `"high"` and `"low"` pick a profile explicitly.
- Rendering pauses when the page or background is hidden and respects reduced-motion preferences. If WebGL fails or the context is lost, a poster of the scene in the active console's look is shown instead; live rendering resumes when the context is restored.

The package doesn't dim or recolor your foreground. Choose text colors and overlays that stay readable over the scene, and keep controls in HTML above it.

## Make a scene

`defineScene` takes palette and camera data plus a builder. The kit creates geometry at runtime, so this example needs no image files:

```ts
import { createBackground, defineScene } from "@uppercut-labs/retro-game-backgrounds";

const harbor = defineScene({
  id: "my-harbor",
  title: "My Harbor",
  palette: {
    body: "#607b80",
    accent: "#b3a77c",
    stone: "#637985",
    metal: "#99a6a5",
    light: "#f1d7a2",
    water: "#31566c",
    sky: "#1e344b",
    fog: "#6b8997",
  },
  fog: [12, 110],
  cameras: {
    survey: { from: [12, 8, 16], to: [8, 7, 14], target_from: [0, 0, 0], target_to: [0, 0, 0], fov: 50 },
    detail: { from: [5, 3, 7], to: [4, 3, 6], target_from: [0, 0, 0], target_to: [0, 0, 0], fov: 50 },
  },
  build(kit) {
    kit.box({ position: [0, -0.5, 0], size: [8, 1, 8], material: "stone" });
    kit.box({ position: [0, 1.5, 0], size: [1, 3, 1], material: "light" });
  },
});

createBackground({ element: "#background", scene: harbor, console: "psx" });
```

Custom scenes render in every console look. They can give a `poster` image URL for the fallback, or `posters: { dreamcast, n64, psx }` for one per look. Scene IDs use lowercase letters, digits and hyphens.

## Built-in scenes

Every ID below works as `@uppercut-labs/retro-game-backgrounds/scenes/<id>` and as the element's `scene` attribute. The list is also exported as `sceneIds`.

|                        |                          |                           |                          |
| ---------------------- | ------------------------ | ------------------------- | ------------------------ |
| `tape-terraces`        | `cassette-cathedral`     | `radio-observatory`       | `flooded-arcade`         |
| `copper-fungal-mesa`   | `black-ocean-causeway`   | `prism-quarry`            | `inverted-orchard`       |
| `clockwork-tidelocks`  | `kilnstep-foundry`       | `kitebone-viaduct`        | `lantern-moth-cloister`  |
| `coilwell-descent`     | `moonseed-conservatory`  | `counterweight-monastery` | `fossil-sail-harbor`     |
| `ochre-relay-ruins`    | `neon-drift-interchange` | `paper-moon-parade`       | `pocket-planet-orchard`  |
| `midnight-platform-09` | `coral-signal-trench`    | `vector-dojo-showdown`    | `atlas-of-little-worlds` |
| `signal-freightyard`   |                          |                           |                          |

Seventeen scenes are ports of earlier authored Godot stages. The other eight (`atlas-of-little-worlds`, `coral-signal-trench`, `midnight-platform-09`, `neon-drift-interchange`, `ochre-relay-ruins`, `paper-moon-parade`, `pocket-planet-orchard`, `vector-dojo-showdown`) are newer browser adaptations. Their exported meshes keep the authored topology in every look.

## Moving from the old packages

| Before                                                           | Now                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------ |
| `@uppercut-labs/ps1-backgrounds`                                 | `@uppercut-labs/retro-game-backgrounds` with `console: "psx"`      |
| `@uppercut-labs/n64-backgrounds`                                 | `@uppercut-labs/retro-game-backgrounds` with `console: "n64"`      |
| `@uppercut-labs/dreamcast-backgrounds`                           | `@uppercut-labs/retro-game-backgrounds` (Dreamcast is the default) |
| `<ps1-background>`, `<n64-background>`, `<dreamcast-background>` | `<retro-game-background console="…">`                              |
| `ps1-background-error` and the other per-console events          | `retro-game-background-error` and `retro-game-background-restored` |
| `scene.poster` on built-in scenes                                | `scene.posters.dreamcast`, `.n64` and `.psx`                       |

Scene IDs, scene import paths (`/scenes/<id>`), options and handle methods are otherwise unchanged. Each console renders the same pixels it did in the old packages.

## Development

```sh
npm ci
npm run check
npm test
npm run dev
```

The scripts and tests are TypeScript that Node 22.18 or later runs directly, with no compile step.

`npm run dev` builds the package and serves a demo that switches between every console, scene, camera, motion and quality setting. `npm run build:demo` writes a static copy of it to `demo-dist/`.

With the demo running, `npm run qa:browser` checks rendering, fallback, context restore, console switching, reduced motion, hidden-page pausing and mobile layout in headless Chrome. Set `BACKGROUNDS_URL` if Vite chose a port other than 5173, and `CHROME_PATH` if Chrome isn't installed in the usual place. `npm run capture:posters` re-renders all 75 fallback posters into `src/posters/<console>/`, and `npm run sync` embeds them in the scene modules. You only need to do this after changing a render profile.

## Releasing

Bump `version` in `package.json`, run `npm install` and merge that to `main`. Then, from a clean checkout of `main`:

```sh
npm ci
npm run check
npm test
npm pack
gh release create v<version> uppercut-labs-retro-game-backgrounds-<version>.tgz --target "$(git rev-parse HEAD)" --title <version> --generate-notes
```

Publishing the release starts the `Publish to npm` workflow, which uploads the attached tarball through npm [trusted publishing](https://docs.npmjs.com/trusted-publishers). It needs no npm token and nobody approves it. The release is done when `npm view @uppercut-labs/retro-game-backgrounds version` prints the new version.

## License and credit

Retro Game Backgrounds is **source available under Apache License 2.0 with the Commons Clause License Condition v1.0**. It is free to install and can be used on commercial websites. The Commons Clause restricts selling the library itself, or a product or service whose value derives entirely or substantially from its functionality. See [LICENSE](LICENSE) for the exact terms and [NOTICE](NOTICE) for attribution to Devin Thomas and Uppercut Labs. Websites that use it don't need a visible credit link.

The scenes adapt original procedural concepts by Devin Thomas. Three.js is a separate MIT-licensed dependency.
