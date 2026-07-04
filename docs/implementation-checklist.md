# FireworksHDR Implementation Checklist

This checklist translates `FIREWORKS_HDR_SPEC.md` into engineering gates for the first WebGPU vertical slice. It is intentionally implementation-facing: each section names the resources, pass ordering, failure behavior, and validation evidence expected before the feature is considered complete.

## Scope Rules

- Keep hot simulation state GPU-resident after initialization.
- Use CPU work for device setup, camera/UI state, resource creation, show compilation, sparse uploads, command encoding, and debug readbacks only.
- Do not add CPU particle loops, CPU-side per-particle sorting, or per-frame simulation readbacks.
- Treat every GPU pool as fixed-capacity and quality-tier dependent.
- Prefer deterministic integer seed derivation for every scheduled spawn.

## 1. WebGPU Compute Scheduling

### Frame Inputs

- [ ] Maintain one frame uniform buffer containing simulation time, delta time, frame index, camera matrices, quality tier, output mode, and debug flags.
- [ ] Upload show instructions through a fixed-width GPU-visible instruction buffer or ring buffer.
- [ ] Track instruction buffer capacity, write cursor, read/scan range, and consumed status separately from authored show JSON.
- [ ] Store all scheduler-visible timestamps in simulation time, not wall-clock time.
- [ ] Clamp or substep large `deltaTime` values so particle, wind, and smoke passes remain stable after tab throttling or debugging pauses.

### Required Pass Order

Each submitted frame should preserve this logical order unless a later optimization proves equivalent:

1. [ ] `updateFrameState`: upload or write frame constants.
2. [ ] `scheduleInstructions`: scan pending instructions and enqueue spawn records.
3. [ ] `spawnParticles`: allocate slots and initialize particle state.
4. [ ] `updateWindField`: evolve 3D wind/curl/gust data.
5. [ ] `updateParticles`: integrate live particles with gravity, drag, wind, buoyancy, and collision inputs.
6. [ ] `injectSmoke`: convert eligible particles/events into density, temperature, and velocity writes.
7. [ ] `advectSmoke` / `solveSmoke`: move and dissipate smoke volume data.
8. [ ] `buildLightVolume`: approximate fireworks as clustered/volumetric lights.
9. [ ] `cullParticles`: build visible indices or bins.
10. [ ] `buildIndirectArgs`: write indirect draw arguments.
11. [ ] Render environment, particles, smoke, post process, and final presentation.

### Synchronization and Counters

- [ ] Reset per-frame counters explicitly: spawn queue count, dropped spawn count, visible particle count, indirect draw counts, light cluster count, and debug counters.
- [ ] Keep persistent counters separate from per-frame counters: total emitted, total dropped, maximum occupancy, current active particles.
- [ ] Ensure compute passes that write buffers are completed before later passes read those buffers within the same command encoder sequence.
- [ ] Avoid one global atomic hot spot for all particle allocation once dense bursts are implemented; batch by workgroup or type before contending on global counters.
- [ ] Saturate queues instead of writing past capacity.
- [ ] Record overflow with low-cost counters so the debug UI can report dropped spawns by type or priority.
- [ ] Define priority behavior for saturated queues: preserve shells and visible burst cores before low-priority smoke, debris, or far embers.

### Scheduler Correctness

- [ ] Consume instructions only when `fireTime <= simTime`.
- [ ] Mark consumed instructions in a GPU status buffer so replay/debug can inspect scheduling state.
- [ ] Expand one high-level instruction into zero or more spawn records without CPU intervention.
- [ ] Derive child seeds from instruction seed, spawn record index, and deterministic type salts.
- [ ] Support instructions uploaded several seconds ahead of playback.
- [ ] Make pause, resume, restart, and fixed-frame stepping deterministic with the same seed and show data.
- [ ] Include a stress show that triggers queue saturation intentionally and verifies graceful dropping.

## 2. Particle Buffers and GPU Pools

### Initial Buffer Set

- [ ] `spawnQueue`: fixed-capacity records emitted by the scheduler.
- [ ] `particleStateA`: current particle state.
- [ ] `particleStateB`: next particle state for ping-pong updates or compaction.
- [ ] `activeParticleCount`: current active count and allocator cursor.
- [ ] `visibleParticleIndices`: compacted or binned visible particle references.
- [ ] `indirectDrawArgs`: draw counts for particle batches.
- [ ] `particleDebugStats`: optional low-frequency readback buffer for diagnostics.

### Particle Record

Initial implementations may use an array-of-structs for clarity, but the layout must be documented and stable:

```wgsl
struct Particle {
  positionLife: vec4<f32>,   // xyz + remaining life
  velocityAge: vec4<f32>,    // xyz + age
  colorSize: vec4<f32>,      // linear rgb + size
  aux: vec4<f32>,            // type, seed, temperature, flags
};
```

- [ ] Keep the initial particle record at or near 64 bytes.
- [ ] Avoid rarely used fields in the hot particle record unless they are required by the first vertical slice.
- [ ] Encode type, flags, and seed fields consistently across WGSL and TypeScript.
- [ ] Add a typed TypeScript packing helper for any CPU-authored records.
- [ ] Add WGSL constants for record sizes, queue capacities, and particle type IDs.

### Capacity Tiers

- [ ] Low: target 250k active particles.
- [ ] Medium: target 1m active particles.
- [ ] High: target 4m active particles.
- [ ] Ultra: target 8m+ active particles only when device limits and allocation tests pass.
- [ ] Compute expected memory before allocation and fail down to the next lower tier when allocation fails.
- [ ] Surface the selected tier, requested capacity, actual capacity, and estimated GPU memory in the debug UI.

### Allocation Strategy

Phase 1 append/compact:

- [ ] Spawn pass appends initialized particles until capacity is reached.
- [ ] Update pass writes live particles to the next state buffer.
- [ ] Dead particles are omitted during compaction or marked inactive.
- [ ] Active count is rebuilt or updated on GPU.

Phase 2 free-list:

- [ ] Dead particle indices push into a free-list.
- [ ] Spawn pass pops free-list indices before using append cursor.
- [ ] Overflow behavior remains deterministic and visible in debug counters.

Phase 3 type pools:

- [ ] Split spark, smoke injection, trail segment, shell/projectile, and debris pools only when profiling shows shared-pool costs or divergent behavior.

### Rendering Outputs

- [ ] Build visible particle indices on GPU.
- [ ] Bin or batch particles by render type before draw argument generation.
- [ ] Use indirect draw arguments written by compute for particle draws.
- [ ] Keep additive spark rendering independent of full particle sorting.
- [ ] Use weighted blended transparency or buckets for embers/debris if needed.
- [ ] Keep smoke billboard fallback GPU-spawned and GPU-updated.

## 3. HDR Canvas and Color Pipeline

### Internal HDR Targets

- [ ] Main scene color target uses `rgba16float`.
- [ ] Bloom pyramid uses `rgba16float`.
- [ ] Firework light accumulation uses `rgba16float` by default.
- [ ] Smoke lighting volume uses `rgba16float` or a documented packed equivalent.
- [ ] Depth target is recreated on resize with matching canvas dimensions.
- [ ] SDR presentation path tone maps from internal HDR before writing to the preferred 8-bit canvas format.

### Canvas Configuration

Preferred HDR display path:

- [ ] Detect HDR display availability with `matchMedia("(dynamic-range: high)")`.
- [ ] Detect wide gamut availability with `matchMedia("(color-gamut: p3)")`.
- [ ] Try `GPUCanvasContext.configure()` with `format: "rgba16float"`.
- [ ] Use `colorSpace: "display-p3"` when P3 is available, otherwise `"srgb"`.
- [ ] Use `toneMapping: { mode: "extended" }` only when HDR dynamic range is available.
- [ ] Set `alphaMode: "opaque"`.
- [ ] Reconfigure when dynamic range or color gamut media queries change.

Fallback SDR path:

- [ ] Use `navigator.gpu.getPreferredCanvasFormat()`.
- [ ] Use `toneMapping: { mode: "standard" }`.
- [ ] Keep the same simulation, particle buffers, show data, and internal HDR render targets.
- [ ] Make SDR fallback explicit; do not rely on accidental clamping of HDR values.

### Output Modes

- [ ] `OutputMode.HdrExtended`: tone map for HDR presentation while preserving values above SDR white.
- [ ] `OutputMode.SdrToneMapped`: compress highlights and clamp final output to `[0, 1]`.
- [ ] Debug UI reports one of `HDR Extended`, `Wide Gamut SDR`, or `sRGB SDR`.
- [ ] Debug UI exposes `sceneExposure`, `paperWhiteNits`, `assumedPeakNits`, `highlightCompression`, `bloomIntensity`, and `saturationPreserve`.
- [ ] Calibration view includes bars or fireworks samples above SDR white.
- [ ] Gamut/clamp debug overlays do not alter simulation state.

### Color Correctness

- [ ] Convert UI-authored sRGB colors into linear working values before upload.
- [ ] Keep particle emission, bloom, smoke lighting, water highlights, and light volumes in linear HDR.
- [ ] Accumulate bloom from unclamped HDR values.
- [ ] Apply exposure and highlight rolloff in final post, not during simulation.
- [ ] Preserve hue under highlight compression as much as practical.
- [ ] Apply SDR dithering, especially for dark smoke/fog gradients.

## 4. Validation Criteria

### Smoke and Wind

- [ ] Wind is represented as a 3D field or documented storage-buffer grid.
- [ ] Medium tier starts around `96 x 48 x 96` for wind and smoke unless device limits require a lower tier.
- [ ] Sparks, embers, smoke, shells, and trails have distinct wind coupling values.
- [ ] Smoke injection writes density, temperature, and velocity.
- [ ] Smoke advects with wind, rises through buoyancy, dissipates over time, and receives firework light.
- [ ] Debug views show wind slices, smoke density slices, and smoke temperature slices.

### Scheduling and Determinism

- [ ] A scripted show can upload multiple events ahead of playback.
- [ ] GPU scheduler triggers events by simulation time.
- [ ] Restarting a show with the same seed produces repeatable burst timing, approximate particle distribution, and dropped-spawn counts.
- [ ] Pausing and stepping one frame does not consume future instructions early.
- [ ] Queue saturation test reports dropped spawns without crashes, validation errors, or buffer overruns.

### Particle Scale

- [ ] Low tier reaches 250k active particles on a capable WebGPU device.
- [ ] Medium tier reaches 1m active particles on a capable WebGPU device.
- [ ] Active particle count, visible particle count, dropped spawn count, and pool occupancy are visible in debug UI.
- [ ] Particle update and render timing can be captured through timestamp queries when supported.
- [ ] If timestamp queries are unavailable, the app reports that limitation and keeps coarse CPU-side frame timing separate from GPU timing.

### HDR and Presentation

- [ ] Internal scene color and bloom remain floating point on every tier.
- [ ] HDR-capable browser/display combinations can select `rgba16float` canvas output with extended tone mapping.
- [ ] SDR display/browser combinations use explicit tone mapping and do not flatten bright bursts into white blobs.
- [ ] Dynamic range changes trigger presentation reconfiguration without app restart.
- [ ] Screenshots and captures are labeled as SDR capture, browser-composited HDR screenshot, or raw HDR buffer readback.
- [ ] Wide-gamut toggle/inspection does not change simulation state or seed results.

### Environment Integration

- [ ] Terrain, grass, water, sky, smoke, particles, bloom, and final post compose into one scene.
- [ ] Lake reflections visibly respond to bright fireworks.
- [ ] Grass and terrain receive approximate firework lighting without one-light-per-particle behavior.
- [ ] Quality tiers scale particle capacity, smoke/wind resolution, reflection quality, and post-process cost.

### WebGPU Robustness

- [ ] Device limits are queried before selecting capacities, workgroup sizes, and texture dimensions.
- [ ] Allocation failure falls down to a lower tier before surfacing a fatal error.
- [ ] Resize recreates canvas-dependent render targets without leaking old resources.
- [ ] Validation error handling identifies the pass or resource that failed.
- [ ] Normal playback avoids per-frame readbacks.
- [ ] Debug readbacks are asynchronous and low frequency.

## 5. Minimum Vertical Slice Gate

The first complete slice is ready for broader polish only when all of these are true:

- [ ] TypeScript compiles and WebGPU initializes with a visible canvas.
- [ ] The renderer creates internal `rgba16float` HDR targets and a working SDR fallback presentation path.
- [ ] A small authored show compiles into fixed-width GPU instructions.
- [ ] The GPU scheduler consumes instructions by simulation time.
- [ ] GPU compute spawns, updates, culls, and indirectly renders particles.
- [ ] At least one shell launches, bursts, emits smoke, and lights the HDR scene.
- [ ] Debug UI shows selected quality tier, output mode, active particles, queue occupancy, dropped spawns, and frame timing status.
- [ ] A deterministic restart produces the same instruction consumption and comparable particle statistics.
- [ ] The app can intentionally exceed spawn capacity and recover by dropping lower-priority spawns.
- [ ] No CPU-side particle simulation, sorting, or per-frame particle readback is required.

## 6. Correctness Risks to Track During Implementation

- WebGPU device limits can invalidate target capacities, bind group layouts, storage buffer sizes, or 3D volume dimensions on some browsers.
- `rgba16float` canvas configuration and extended tone mapping are capability-driven; HDR presentation must fall back cleanly without changing simulation behavior.
- Atomic allocation and compaction can become the bottleneck before raw particle shading does.
- Queue saturation must be deterministic and bounded, or dense finales will produce non-repeatable behavior.
- HDR screenshots are not reliable proof of physical HDR output unless labeled by capture path.
- Large particle buffers can fit in memory but still exceed bandwidth budgets at High and Ultra tiers.
- Browser GPU timing support may be missing, restricted, or noisy, so validation cannot depend exclusively on timestamp queries.
