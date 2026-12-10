# Procedural Heatmap

Create, combine, inspect, and export scalar fields from procedural noise, images, meshes, and weighted points. Edit the field in 2D, inspect it on a 3D surface, and export textures, contours, numeric samples, or geometry. The app runs in your browser and deploys as a static GitHub Pages site.

[Open Procedural Heatmap](https://dovvnloading.github.io/Procedural-heatmap/)

## Features

- **Terrain and placement masks:** seeded fractal noise, ridged noise, billow noise, cellular distances, domain warping, and seamless procedural tiles.
- **Proximity fields:** weighted source points with Gaussian, linear, inverse, or nearest-distance falloff. Import coordinates or author points directly on the field.
- **Image-driven signals:** image luminance, red, green, blue, and alpha channels as composable scalar inputs.
- **Mesh fields:** load a triangle mesh, map fields using its UVs or an XY/XZ/YZ planar projection, and bake geometric curvature, height, or slope signals.
- **Layer compositing:** independent layers with visibility, opacity, and normal/add/multiply/screen/max/min/subtract blending, followed by normalization, range mapping, inversion, and gamma.

Layer modifier stacks provide up to eight ordered, non-destructive smooth curves, thresholds, terraces, levels, and inversions per layer. Output levels can lock the current raw normalization range so later edits and export sizes use the same mapping. Both additions are optional in existing version 1 projects.

The workspace includes a 2D preview, orbitable 3D surface, signal distribution and statistics, selectable palettes, contour overlays, undo/redo, local autosave, and portable project files. Palette changes and preview lighting do not change the underlying scalar data.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. To verify and build the deployment artifact:

```sh
npm test
npm run build
npm run preview
```

The build produces `dist/`. It contains only static files; no API keys, server runtime, database, or paid service is required. Assets use relative paths, so the app works under a repository subpath and on a custom domain.

## Publish on GitHub Pages

1. Open the repository's **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Push to `main`, or run the Pages deployment workflow from the **Actions** tab.
4. Open the deployment URL shown by the successful workflow.

The workflow installs locked dependencies, runs the tests, type-checks the application, builds `dist/`, and publishes the Pages artifact. Pull requests run verification without publishing. A successful build is distinct from a successful deployment; Pages must be enabled in repository settings before the publish job can run.

This repository is published at [dovvnloading.github.io/Procedural-heatmap](https://dovvnloading.github.io/Procedural-heatmap/).

See GitHub's [custom Pages workflow documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## Input formats

| Input | Supported formats | Interpretation |
| --- | --- | --- |
| Images | PNG, JPEG, WebP, SVG, AVIF, BMP, GIF | Decoded pixels become image-channel signals. SVG must be self-contained. Animated files use a decoded frame. |
| Triangle meshes | OBJ, ASCII/binary STL, PLY, GLB, embedded glTF | Scene transforms are applied and mesh geometry is combined. External glTF resources and compressed geometry are rejected with an explanation. |
| Point data | CSV, TSV, JSON, GeoJSON | Coordinates become weighted field sources. GeoJSON supports Point, MultiPoint, and point FeatureCollections. |
| Projects | `.heatmap.json` | Stores layers, parameters, appearance, raster sources, and the imported mesh. |

Project downloads use the `.heatmap.json` filename suffix. Existing version 1 `.isofield.json` projects remain compatible and can be imported without renaming. The JSON schema and existing browser autosave are preserved.

### Point data

CSV can have headers or contain only numeric rows. Accepted header aliases include `longitude`/`lon`/`lng` for `x`, `latitude`/`lat` for `y`, and `weight`/`value`/`intensity` for `strength`.

```csv
x,y,strength,radius
0.25,0.30,1.0,0.15
0.72,0.65,0.7,0.20
```

Equivalent JSON:

```json
[
  { "x": 0.25, "y": 0.30, "strength": 1.0, "radius": 0.15 },
  { "x": 0.72, "y": 0.65, "strength": 0.7, "radius": 0.20 }
]
```

Coordinates already in `[0, 1]` are preserved. Other coordinates are centered and scaled uniformly to fit the square field, preserving their aspect ratio. This is a geometric normalization, not a geographic map projection. `y = 0` is the top of the 2D field. Radius uses normalized field units; strength defaults to `1`, and radius to `0.15`.

### Mesh signals

Curvature measures local variation in adjacent surface normals. Height is normalized vertical position; slope measures inclination. These are geometric authoring signals, not a heat-transfer model, finite-element stress solution, or skeletal deformation analysis. Use them to guide masks and authored influence zones; physical claims require a separate simulation with materials, loads, and boundary conditions.

UV projection gives the most predictable texture baking when the mesh has a nonoverlapping UV layout. Planar projections can overlap or hide parts of a closed surface. The selected mesh projection and procedural terrain height scale are retained in autosave and portable project files, so reopening a project preserves its geometry mapping and terrain export shape. Geometry baking runs in a worker to keep the workspace responsive. Imported materials, rigs, animation, and textures are not a simulation input.

## Export formats

| Format | Contents | Intended use |
| --- | --- | --- |
| Color PNG | Palette-mapped field with selected contour and shading appearance | Presentation, compositing, visual texture |
| Grayscale PNG | 8-bit scalar values | General masks |
| 16-bit PNG | True single-channel, 16-bit linear scalar values | Height maps, displacement, higher-precision masks |
| CSV | Row-major floating-point mapped scalar grid | Numeric analysis and custom pipelines |
| Raw CSV | Float32 composited samples before global normalization, levels, inversion and gamma | Unmapped numeric analysis |
| SVG contours | Vector isolines at evenly spaced scalar levels | Vector overlays and further editing |
| Vertex-colored PLY/OBJ | Field colors on imported geometry, or a generated terrain mesh when no mesh is loaded | 3D handoff and inspection |
| Project JSON (`.heatmap.json`) | Editable composition and source assets | Portable projects and backups |

Scalar exports contain the generated field values without palette, contour, or lighting effects. A 16-bit PNG quantizes `[0, 1]` to `[0, 65535]` and includes no color-management gamma transform. CSV retains the computed Float32 values. Contour SVGs sample fields larger than 1024 pixels at a reduced grid for manageable vector output; their metadata records the sampling step. Mesh exports preserve imported topology when a mesh is loaded. Otherwise, they generate a heightfield surface using the current terrain height scale. PLY carries explicit scalar values alongside vertex RGB; OBJ vertex RGB is an extension whose support depends on the receiving application.

## Privacy, persistence, and practical limits

Source files are decoded and processed locally. Field computation runs in a Web Worker, and mesh display uses WebGL. Interactive fields above 512² show a 256² preview before refining to the requested resolution. Completed worker computations reuse unchanged generator samples in a bounded 64 MiB LRU cache; source assets are registered once per idle worker and replaced when the project assets change. Obsolete in-flight computation is still terminated to avoid stale results. Exports always compute the requested output resolution. Export generation and encoding run together in an isolated, cancellable worker (color and grayscale PNG use the DOM encoder on older browsers lacking OffscreenCanvas). The app contains no analytics, asset-upload service, or external processing endpoint. The site host still receives normal requests for the application files.

Autosave uses the browser's local IndexedDB storage. Saved data is validated before restoration; changes are saved in order, and a storage failure is reported in the workspace. Clearing site data, changing browsers, or using private browsing can remove that state. Download a project file for a durable, portable backup.

- Image inputs are resampled to a maximum edge of 2048 pixels to bound memory use. Non-interlaced 16-bit grayscale PNGs up to 4096 pixels per edge are decoded as linear scalar data without 8-bit canvas quantization (native samples preserved up to the 2048-pixel source limit). Other image formats use browser decoding.
- The 2D and 3D views and SVG exports use the same 1–64 interior contour levels. Older projects with more than 64 levels are loaded at 64.
- Point imports support up to 10,000 sources. Large point fields and high-resolution exports are CPU-intensive.
- Mesh imports allow up to 1.5 million vertices and 120 MB per file. Complex meshes should be decimated before interactive work.
- Project files are limited to 128 MB, with up to 16 million raster samples across all sources.
- 16-bit PNG export requires a browser supporting `CompressionStream`; CSV remains available for scalar data.
- A modern browser with WebGL2 is recommended for 3D inspection. 2D field creation does not depend on WebGL.

### Dense point fields

Every valid imported source contributes to the field. For dense Gaussian layers with falloff exponent `2`, the engine groups shared source radii, deposits all weighted source positions with cubic interpolation, and uses separable FFT convolution. It selects this accelerated path for groups of at least 64 sources whose effective radius covers at least 16 pixel spacings. This is a numerical rasterization of the continuous signal, so small interpolation differences can appear relative to direct evaluation. Error bounds in `src/engine/points.ts` describe the raw signal before normalization and output levels; normalization can amplify an absolute difference when the field's range is very small.

Nearest-source fields use an exact spatial bounding-volume tree. Smaller or compact contributions are evaluated directly, preserving each source position and radius. Direct point-field computation has a budget of 120 million estimated evaluations per layer. Dense Gaussian processing supports up to 16 shared-radius groups. A configuration that exceeds those budgets fails with an actionable message; it never silently discards or samples away source points. For large datasets, use Gaussian falloff `2` with shared radii or Nearest, and reduce resolution when needed.

## Architecture

`src/engine/` contains deterministic scalar generation, compositing, palettes, and the computation worker. `src/mesh/` contains mesh import, geometry signals and their bake worker, projection, and imported-mesh/terrain export. `src/io/` handles local file parsing, strict project validation, PNG encoding, CSV, and vector contours. React owns the workspace state and controls; Three.js renders the surface viewport. Vite builds the static application.

Tests cover deterministic fields, tile boundaries, blending and distance behavior, mesh validation and orientation, contour topology, project and autosave round-trips, worker cancellation and error cleanup, and binary export structure. The PNG16 test inflates the encoded image, checks its exact 16-bit samples, and verifies PNG chunk CRCs.

## License

This repository retains its original [GNU Affero General Public License v3.0](LICENSE).
