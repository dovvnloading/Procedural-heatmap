# QA report

## Recorded CI evidence

The first [pull-request CI run](https://github.com/dovvnloading/Procedural-heatmap/actions/runs/48394353884) verified commit [`ea874e24f465ad0235d57041a2ad8ba659dbddaa`](https://github.com/dovvnloading/Procedural-heatmap/commit/ea874e24f465ad0235d57041a2ad8ba659dbddaa).

| Check | Result |
| --- | --- |
| Unit and regression tests | **62 passed, 0 failed.** |
| App TypeScript and production build | **Passed.** |
| Chromium browser suite | **All 10 tests passed on the first attempt, in 33.3 seconds.** |
| Screenshot review | All six captured screenshots reviewed; a portrait ruler overlap was identified and subsequently corrected. |

The [browser QA artifact](https://github.com/dovvnloading/Procedural-heatmap/actions/runs/48394353884/artifacts/16328599789) contains the report and screenshots. Tests run against the production bundle using Chromium with SwiftShader software rendering, at 1440 × 1000 desktop and emulated mobile sizes of 390 × 844 and 844 × 390.

Reviewed desktop captures are retained in the repository: [field workspace](qa/desktop-workspace.png) and [comparison view](qa/desktop-compare.png).

The results above apply to the recorded commit. Subsequent App/CSS refinements have passed a local production build, and CI repeats the complete suite for each branch update. See the [current pull-request checks](https://github.com/dovvnloading/Procedural-heatmap/pull/1/checks) for the latest commit result and artifacts.

## Verified browser coverage

The scenarios are defined in [`tests/e2e/workspace.spec.ts`](../tests/e2e/workspace.spec.ts). Every scenario asserts that the page has no uncaught exceptions or error-level console messages.

| Scenario | What the passing test verifies |
| --- | --- |
| Desktop field | Default project and selected view; a field with more than 32 sampled colors; enabled export; no page overflow. |
| Numeric controls | Typing 3.7 octaves produces 4; typing frequency 4.26 produces 4.3; matching slider values; undo and redo; recomputed field. |
| Keyboard sources | Add a fourth point from the canvas, move it with an arrow key, delete it, and restore it with undo. |
| Superseded example | Delay the curvature worker's result, switch to Proximity, release the old result, and confirm the newer project, view, and sources remain intact. |
| Surface and comparison | Palette-colored geometry appears in 3D and Compare; keyboard pan/zoom/reset commands complete with the surface still rendered; no page overflow. |
| PNG16 and project round-trip | Download a 256 × 256 single-channel 16-bit PNG, inflate its samples, and confirm nonconstant data. Save a point-based project, import it after switching examples, and compare its name, layers, settings, appearance, projection, and height scale. |
| Mobile panels and renaming, both sizes | A field canvas at least 150 px on each side; Inputs/Controls/Canvas navigation; visible project renaming; no page overflow. |
| Storage failure, both sizes | With IndexedDB forced to fail, display a backup action and download a valid project containing layers. |

The two mobile rows each run at both sizes, bringing the suite to ten tests.

## Visual review

Reviewed `desktop-workspace.png`, `desktop-compare.png`, both mobile canvas screenshots, and both mobile storage-warning screenshots. The review found readable controls and useful canvas space at the captured sizes. The portrait ruler overlapped the floating tools; the follow-up CSS places its vertical scale in the existing right gutter without reducing the field size. Updated captures are available through the current pull-request checks. No export-dialog screenshot was captured in this run.

## Unit regression coverage

| Area | Covered cases |
| --- | --- |
| Scalar engine | Seed determinism; procedural controls; seamless boundaries; radial and weighted sources; bilinear image sampling; blending; output bounds; Float32 statistics. |
| Dense fields | Gaussian acceleration compared with direct evaluation; nearest-source search compared with exhaustive evaluation; wrapping/radii; explicit work-budget failure. |
| Export data | Palette operations preserve scalars; periodic derivatives; exact PNG16 samples and checksums; row-major CSV; contour intersections and saddle topology. |
| Geometry and mapping | OBJ/STL/GLB; glTF embedding and allocation checks; mirrored winding; malformed indices/attributes; faceless/collapsed meshes; UV orientation; curvature; reconstructed slope normals; terrain and PLY round-trips. |
| Projects and autosave | Source references and sample lengths; typed buffers; corrupt saved data; legacy projection/height defaults; portable round-trips. |
| Worker lifecycle | Completion, cancellation, late results, computation/clone/message errors, cleanup, and surface-worker timeout. |

Worker lifecycle unit tests use controlled doubles. The browser suite also exercises actual field and surface workers.

## Areas not yet verified in browsers

- Firefox, Safari/WebKit, physical touch devices, and hardware GPU combinations; the recorded browser run uses Chromium emulation and software WebGL.
- Full modal Tab/Shift+Tab trapping, Escape behavior, focus restoration, and screen-reader navigation. These received source review; the browser suite opens and closes the export dialog without testing the complete focus sequence.
- Every image, point, mesh, and export format through the browser file-picker/download flows. Browser coverage includes a point-based project and PNG16; other formats have the unit coverage described above.
- Pointer dragging/pinching, all layer duplicate/reorder/visibility combinations, imported values outside slider ranges, autosave across a page reload, active export cancellation in the UI, and WebGL-unavailable fallback.

## Practical limits

Dataset, mesh, raster, and export limits are documented in the README. All imported points contribute to computation; the viewport displays the first 200 editable handles plus a selected handle outside that subset. Autosave remains browser-specific. Portable downloads use `.heatmap.json`; existing version 1 `.isofield.json` projects remain readable.
