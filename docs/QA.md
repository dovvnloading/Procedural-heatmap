# QA report

This pass covers the interface redesign, field and geometry correctness, project persistence, worker cancellation, and keyboard/mobile workflows.

## Verification status

| Check | Recorded result |
| --- | --- |
| Unit and regression tests | **62 passed, 0 failed**, including surface-worker cancellation and cleanup. |
| TypeScript | **Passed** for the app and the browser test suite. |
| Production build | **Passed** (TypeScript + Vite production bundle). |
| Browser interaction and responsive checks | 10 CI scenarios added; execution pending. The local preview relay is unavailable in this workspace. |
| Screenshot review | Pending. |

The unit suite and production build pass. `npm run test:e2e` exercises the production bundle in Chromium; the pull-request workflow installs Chromium and uploads its report, screenshots, and traces as `browser-qa`. Browser results must be recorded before treating the visual and interaction checks below as verified.

## Regression coverage

| Area | Cases covered in the test suite |
| --- | --- |
| Scalar engine | Deterministic seeds; procedural controls; exact seamless boundaries; radial falloff; weighted sources; bilinear raster sampling; blending; bounded output; statistics using stored Float32 values. |
| Dense point fields | Accelerated Gaussian results compared with direct evaluation; nearest-source search compared with exhaustive evaluation; wrapping and per-source radius; explicit work-budget failure. |
| Display and scalar export | Palette operations preserve values; independent periodic axes; exact PNG16 samples and chunk checksums; row-major CSV; linear-ramp contours; bilinear saddle topology. |
| Geometry | OBJ/STL/GLB parsing; embedded glTF policy; oversized/cyclic data rejection; transformed and mirrored winding; malformed index and attribute rejection; faceless/collapsed mesh rejection. |
| Surface mapping | UV orientation; curvature across split vertices; reconstructed normals for slope; terrain export matching viewport heights, coordinates, and winding; colored PLY round-trip. |
| Project and autosave | Source references and sample lengths; typed asset restoration; invalid stored values rejected before use; legacy projection/height defaults; portable project round-trip. |
| Export worker lifecycle | Completion; pre-cancellation; active cancellation; structured-clone failure; missing results; computation and message-deserialization errors; resource cleanup. |
| Surface-worker lifecycle | Completion; pre-cancellation; active cancellation; queued late results; worker and clone errors; timeout; resource cleanup. |

The lifecycle tests use controlled worker doubles. Actual browser workers and rendering remain part of the browser checks.

## Source review

The implementation includes:

- Serialized autosaves and validated restoration, with visible download guidance when local storage fails.
- Request identity and document checks for asynchronous imports, examples, and surface bakes.
- Cancellation and cleanup of obsolete field, bake, and export work.
- Editable numeric drafts, range-step normalization, and preservation of untouched imported values.
- Modal focus handling and inert background controls; keyboard view switching; selected-state labels.
- Mobile project renaming, a persistent storage-failure action, and a compact layout for short viewports.
- Functional labels and a charcoal/orange interface palette. Calculated contrast is 14.46:1 for main text on panels, 7.13:1 for muted text on panels, and 8.33:1 for primary-button text on its accent background.

These are code-review findings. The browser checks below confirm their rendered behavior.

## Browser checks pending

| Workflow | Required check |
| --- | --- |
| Desktop layout | Inspect the field, surface, comparison view, both side panels, and export dialog at a normal desktop size and a narrow desktop breakpoint. |
| Phone layout | Switch Inputs/Canvas/Controls; rename the project from its menu; inspect controls and dialogs for clipping and horizontal overflow. |
| Short landscape layout | At 844 × 390, confirm that the field remains visible and controls, inputs, and export actions remain reachable. |
| Keyboard | Navigate the view tabs with arrows/Home/End; use field tools; cycle focus inside dialogs; close with Escape; confirm focus returns to the opener. |
| Numeric editing | Clear and replace numeric values; enter decimals; check integer controls; focus and blur imported values outside the convenient slider range without changing them. |
| Field editing | Add, select, move, and remove sources; duplicate/reorder/hide layers; undo/redo; verify current statistics and stale-preview errors. |
| Import and persistence | Import representative image, point, mesh, and project files; reject malformed files; reload a saved project; confirm a storage failure leaves download guidance available. |
| Export | Generate color/scalar/vector/mesh output; cancel an active export; reopen the dialog; confirm the download matches the chosen project and format. |
| Async replacement | Start a surface example or bake, change the project, and verify that late results preserve the newer edits. Check export availability while a replacement operation is pending. |
| Rendering fallback | Verify the 2D workspace remains usable when WebGL is unavailable and that the surface explains the failure. |

## Practical limits

The existing dataset, mesh, raster, and export limits remain documented in the README. All imported points contribute to computation; the viewport displays the first 200 editable handles plus a selected handle outside that subset. Local autosave remains browser-specific; portable project downloads use `.heatmap.json`, and existing version 1 `.isofield.json` projects remain readable.
