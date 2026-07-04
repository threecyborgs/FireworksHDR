# FireworksHDR Comprehensive Spec Sheet

## 1. Project Vision

FireworksHDR is a real-time WebGPU fireworks simulator built around GPU-resident simulation, rendering, lighting, terrain, water, smoke, and atmospheric effects. The CPU is only responsible for user input, camera state, high-level scheduling commands, resource creation, and frame submission. Firework behavior, particle birth, particle integration, smoke advection, wind fields, indirect draw counts, culling, sorting support, lighting data, and visual accumulation are handled on the GPU.

The target experience is a cinematic 3D night landscape with a lake, rolling terrain, dense procedural grass, volumetric smoke drifting through 3D turbulent wind, reflective water, clouds, bloom, HDR tone mapping, and millions of visible particles across sparks, trails, embers, smoke, debris, and ground-level effects.

## 2. Core Goals

- Simulate fireworks in full 3D space, not as billboard-only 2D effects.
- Support millions of particles with GPU compute integration and GPU-driven rendering.
- Batch firework instructions from the CPU so the GPU can trigger events by simulation time.
- Keep all hot simulation state GPU-resident after initialization.
- Use compute shaders for spawning, updating, culling, compaction, indirect draw arguments, wind, smoke, lighting volumes, and temporal accumulation.
- Render a beautiful environment: terrain, procedural grass, large reflective lake, clouds, volumetric smoke, and HDR lighting.
- Make the scene interactive: free camera, timeline playback, scripted shows, debug visualizers, and quality controls.
- Build around deterministic seeds so shows can be replayed and debugged.

## 3. Non-Goals

- No CPU particle loops.
- No per-particle CPU readback during normal play.
- No physics engine dependency for the particle core.
- No required backend service for the initial local simulator.
- No full offline path tracing target for the first version.
- No exact real-world pyrotechnics chemistry model; visual plausibility and controllability matter more than physical exhaustiveness.

## 4. Target Platform

- Runtime: browser with WebGPU support.
- Language: TypeScript for app orchestration, WGSL for GPU shaders.
- Rendering: custom WebGPU renderer, not a high-level scene graph for the particle core.
- Optional helper libraries:
  - `gl-matrix` or equivalent for CPU camera math.
  - `lil-gui` or local custom controls for debug tuning.
  - Vite for development server and bundling.
- Future compatibility target: Chrome, Edge, Safari Technology Preview/current Safari WebGPU, and Firefox WebGPU when stable enough.

## 5. High-Level Architecture

```mermaid
flowchart TD
    UI["UI / Show Editor"] --> CPU["CPU Orchestrator"]
    CPU --> Commands["GPU Command Ring Buffer"]
    CPU --> FrameParams["Frame Uniforms"]
    CPU --> Uploads["Sparse Resource Uploads"]

    Commands --> Scheduler["GPU Show Scheduler Compute"]
    FrameParams --> Scheduler
    Scheduler --> SpawnQueues["GPU Spawn Queues"]

    SpawnQueues --> ParticleSpawn["Particle Spawn Compute"]
    ParticleSpawn --> ParticleState["Particle State Buffers"]
    ParticleState --> ParticleUpdate["Particle Integrate Compute"]
    Wind["3D Wind / Curl Noise Volume"] --> ParticleUpdate
    ParticleUpdate --> Culling["GPU Culling / Binning / Draw Args"]
    Culling --> RenderParticles["Particle Render Passes"]

    Wind --> SmokeSim["Volumetric Smoke Compute"]
    SmokeSim --> SmokeRender["Volumetric Smoke Raymarch"]

    Terrain["Terrain / Grass Compute + Render"] --> Lighting["Lighting / Shadow / Reflection Data"]
    Water["Water Simulation + Reflections"] --> Lighting
    RenderParticles --> HDR["HDR Composition"]
    SmokeRender --> HDR
    Lighting --> HDR
    HDR --> Post["Bloom / Tone Map / TAA"]
    Post --> Screen["Canvas"]
```

## 6. CPU Responsibilities

The CPU may do:

- Initialize WebGPU device, pipelines, bind groups, textures, and buffers.
- Load and compile WGSL shader modules.
- Maintain camera and UI state.
- Upload batched show instructions into GPU-visible buffers.
- Submit frame command encoders.
- Resize render targets.
- Load textures and static mesh assets.
- Read back low-frequency diagnostics only when debug panels request them.

The CPU must not do:

- Iterate over particles.
- Decide individual particle births after instructions are uploaded.
- Sort every particle on CPU.
- Calculate wind, smoke, per-particle lighting, or per-particle collision.
- Read back simulation state every frame.

## 7. GPU Responsibilities

The GPU owns:

- Firework instruction decoding and time-based triggering.
- Spawn budgeting and overflow handling.
- Particle allocation and free-list management.
- Particle integration in 3D.
- 3D wind noise and curl turbulence.
- Smoke density, temperature, velocity, and light scattering volumes.
- Particle culling, binning, and indirect draw counts.
- Lighting contribution from fireworks.
- Terrain and grass shading.
- Water surface animation, reflection sampling, and lighting.
- HDR render target composition.
- Bloom, exposure, tone mapping, and optional temporal anti-aliasing.

## 8. Firework Instruction Model

CPU sends compact, batched instructions into a GPU command ring. Each instruction describes a firework event or reusable pattern. The scheduler compute pass consumes instructions when `instruction.fireTime <= simTime`.

### Instruction Types

- `LaunchShell`: mortar launch with trail, gravity, burst altitude, and fuse timing.
- `BurstSphere`: spherical particle burst.
- `BurstRing`: circular ring burst oriented by quaternion.
- `BurstPalm`: palm-style spokes with gravity trails.
- `BurstWillow`: long-lived drooping trails.
- `BurstChrysanthemum`: dense symmetric burst.
- `BurstPeony`: short bright spherical burst.
- `BurstCrossette`: particles that split again after delay.
- `BurstStrobe`: intermittent brightness modulation.
- `Comet`: high-brightness moving projectile.
- `Fountain`: ground emitter with continuous cone emission.
- `SmokePuff`: explicit volumetric smoke injection.
- `LightPulse`: temporary local light without visible particles.
- `PatternSequence`: references a GPU-side pattern table with timing offsets.

### Instruction Buffer Layout

The layout should be fixed-width for simple GPU indexing.

```wgsl
struct FireworkInstruction {
  fireTime: f32,
  instructionType: u32,
  seed: u32,
  flags: u32,

  position: vec4<f32>,       // xyz + reserved
  velocity: vec4<f32>,       // xyz + speedScale
  orientation: vec4<f32>,    // quaternion

  colorA: vec4<f32>,         // linear HDR color + intensity
  colorB: vec4<f32>,         // secondary color + mix

  params0: vec4<f32>,        // radius, count, lifetime, size
  params1: vec4<f32>,        // drag, gravityScale, smoke, sparkle
  params2: vec4<f32>,        // pattern-specific
  params3: vec4<f32>,        // pattern-specific
};
```

### Scheduling Requirements

- Instructions can be uploaded many seconds ahead of playback.
- GPU scheduler marks consumed instructions in a status buffer.
- GPU can expand one high-level instruction into many spawn queue records.
- Spawn queues are capacity-limited and must fail gracefully by dropping lowest-priority spawns when saturated.
- Every instruction uses deterministic seed derivation so replay is stable.

## 9. Particle System Design

### Particle Categories

- Shell particles: launched firework bodies with fuse timers.
- Spark particles: bright emissive points with trails.
- Ember particles: dimmer, longer-lived cooling particles.
- Trail particles: ribbon or camera-facing streak segments.
- Smoke particles: optional coarse billboards feeding volumetric density.
- Debris particles: faint non-emissive fragments.
- Grass interaction particles: low-cost ground sparks and embers.

### Particle State Buffers

Use structure-of-arrays or tightly packed array-of-structs depending on shader access patterns. Initial implementation can use array-of-structs for clarity, then split hot fields if bandwidth becomes the limiter.

```wgsl
struct Particle {
  positionLife: vec4<f32>,   // xyz + remaining life
  velocityAge: vec4<f32>,    // xyz + age
  colorSize: vec4<f32>,      // rgb + size
  aux: vec4<f32>,            // type, seed, temperature, flags encoded as needed
};
```

### Particle Capacity Tiers

- Low: 250k active particles.
- Medium: 1m active particles.
- High: 4m active particles.
- Ultra: 8m+ active particles, hardware dependent.

At 64 bytes per particle:

- 1m particles = about 64 MB for primary state.
- Double-buffered 1m particles = about 128 MB.
- 4m particles = about 256 MB primary, about 512 MB double-buffered.

The renderer should expose memory tier controls and fail down cleanly if allocation fails.

### Particle Lifecycle

1. Scheduler emits spawn records.
2. Spawn compute allocates particle slots using atomic counters or a free-list.
3. Update compute integrates position, velocity, life, color, temperature, and size.
4. Dead particles are compacted or returned to a free-list.
5. Culling compute writes visible instances and indirect draw counts.
6. Render pass draws only visible particle batches.

## 10. GPU Allocation Strategy

Phase 1 should use append-only active buffers plus compaction:

- `spawnQueue`
- `particleStateA`
- `particleStateB`
- `activeParticleCount`
- `visibleParticleIndices`
- `indirectDrawArgs`

Phase 2 should move to a free-list allocator:

- Dead particles push their index into a free-list.
- Spawn pass pops from free-list or uses append counter.
- Prevents full compaction cost when particle churn is high.

Phase 3 should add type-specific pools:

- Spark pool.
- Smoke injection pool.
- Trail segment pool.
- Shell/projectile pool.

## 11. Compute Pipeline Passes

### Required Per-Frame Passes

1. `updateFrameState`: writes simulation constants and quality tier values.
2. `scheduleInstructions`: scans pending firework instructions and writes spawn records.
3. `spawnParticles`: expands spawn records into particle state.
4. `updateWindField`: evolves 3D wind and curl noise volumes.
5. `updateParticles`: integrates particles using gravity, drag, wind, buoyancy, turbulence, and collisions.
6. `injectSmoke`: writes density, temperature, and velocity into smoke volumes.
7. `advectSmoke`: advects smoke through the 3D velocity field.
8. `solveSmoke`: applies dissipation, vorticity, buoyancy, and optional pressure projection approximation.
9. `buildLightVolume`: injects firework light into clustered or volumetric lighting structures.
10. `cullParticles`: frustum culls and bins particles by type/depth bucket.
11. `buildIndirectArgs`: writes draw counts for indirect rendering.
12. `renderEnvironment`: terrain, grass, water, sky, clouds.
13. `renderParticles`: emissive particles, trails, embers, debris.
14. `renderSmoke`: volumetric raymarch with lighting.
15. `postProcess`: bloom, exposure, tone mapping, color grading, TAA.

### Optional Advanced Passes

- GPU radix sort or bucket sort for transparent smoke/particle ordering.
- Hierarchical Z buffer for particle occlusion culling.
- Screen-space reflections for water.
- Reflection probe update for lake and terrain.
- Temporal reprojection for smoke and clouds.
- Async compute-style pass grouping where browser and backend allow useful overlap.

## 12. 3D Wind and Noise

Wind must be volumetric and time-varying.

### Wind Field Representation

- 3D texture or storage buffer grid.
- Recommended initial size: `96 x 48 x 96`.
- High tier: `160 x 80 x 160` or tiled cascades.
- Stores velocity vector and turbulence scalar.

### Wind Components

- Base directional wind: large-scale steady flow.
- Curl noise: divergence-free turbulent detail.
- Thermal columns: rising flow from explosions and hot smoke.
- Terrain influence: wind slows near ground and bends around hills.
- Lake influence: smoother flow over water.
- Gust waves: low-frequency coherent variation.

### Particle Coupling

Particles sample wind by world position:

- Sparks: low to medium wind influence.
- Embers: medium wind influence.
- Smoke: high wind influence.
- Shells: low wind influence.
- Trails: inherit source particle wind response.

### Smoke Coupling

Smoke velocity is a mix of:

- Wind field velocity.
- Temperature buoyancy.
- Explosion impulse.
- Vorticity confinement.
- Dissipation and drag.

## 13. Volumetric Smoke

Smoke is a GPU volume, not only billboard sprites.

### Volume Data

- Density volume.
- Temperature volume.
- Velocity volume.
- Optional lighting/extinction volume.

### Smoke Requirements

- Explosions inject hot dense puffs.
- Shell trails inject thin smoke paths.
- Wind advects smoke horizontally.
- Buoyancy lifts hot smoke.
- Density dissipates over time.
- Smoke receives colored light from explosions.
- Smoke self-shadows approximately through raymarch transmittance.

### Rendering

- Raymarch smoke in view space or world space.
- Use low-resolution volume with temporal reprojection.
- Jitter sample positions to reduce banding.
- Composite with HDR scene using physically inspired transmittance:
  - `transmittance = exp(-density * extinction * stepLength)`
  - `scattering = lightColor * phase * density`

## 14. Terrain

Terrain should feel like a large outdoor stage rather than a flat plane.

### Terrain Features

- Rolling hills around a large lake.
- Firework launch pads or barges.
- Shoreline detail.
- Procedural rock and dirt variation.
- Height-based vegetation masks.
- Distance fog integration.

### Terrain Implementation

- Heightmap generated on GPU or loaded from static texture.
- Clipmap or chunked grid for LOD.
- Triplanar or slope-aware material blending.
- Normal reconstruction from height.
- Optional compute-generated terrain textures.

### Terrain Materials

- Grass.
- Dirt.
- Rock.
- Wet shoreline.
- Burn/scorch decals near launch areas.

## 15. Grass System

Grass should be beautiful but must not compete with particles for GPU budget.

### Grass Requirements

- Procedural instanced blades.
- Wind animation from same 3D wind field or a cheaper 2D slice.
- Height and density masks from terrain data.
- Camera-distance LOD.
- Firework lighting affects grass color and highlights.
- Optional local spark glow near ground.

### Grass Rendering Strategy

- Near field: instanced blade meshes or compute-generated blade vertices.
- Mid field: clustered grass cards.
- Far field: terrain material texture detail.
- Use indirect draw for visible grass clusters.
- Use clustered culling per terrain tile.

## 16. Water and Lake Shader

The lake is a major visual anchor and must reflect fireworks.

### Water Features

- Large lake surface with procedural waves.
- Reflection of fireworks, smoke glow, terrain, and sky.
- Fresnel response.
- Normal map wave layers.
- Shoreline foam and wet edges.
- HDR glints from bright explosions.

### Reflection Strategy

Phase 1:

- Screen-space reflections for visible fireworks and terrain.
- Reflection color fallback from sky and light probes.

Phase 2:

- Planar reflection pass at lower resolution for lake.
- Temporal accumulation for smoother reflection.

Phase 3:

- Hybrid SSR plus planar reflection plus volumetric glow approximation.

### Water Lighting

- Direct contribution from bright particle clusters.
- Bloom-ready HDR highlights.
- Reflection roughness controlled by wind strength.
- Ripples modulated by gusts and explosion impulses.

## 17. Clouds and Atmosphere

### Sky

- Night sky gradient with horizon haze.
- Optional stars.
- Moon or distant ambient source.
- Exposure adapts to fireworks.

### Clouds

- Procedural volumetric or layered raymarched clouds.
- Slow wind drift.
- Receive colored illumination from large bursts.
- Low sample count with temporal reprojection.

### Fog

- Height fog over terrain and lake.
- Distance fog tinted by sky and firework light.
- Integrates with smoke and bloom.

## 18. Lighting Model

Fireworks are emissive and should light the world.

### Lighting Data

- Per-particle emissive color.
- Reduced firework light clusters generated from particle groups.
- Light volume or clustered light grid.
- Smoke lighting volume.

### Lighting Strategy

- Do not create one light per particle.
- Build approximate lights from bursts:
  - one core light per active explosion,
  - several secondary colored lobes for large bursts,
  - temporal decay matching particle brightness.
- Inject bright particles into a low-resolution light volume for smoke and fog.
- Terrain, grass, and water sample clustered lights or a light volume.

### HDR Requirements

- Linear HDR render targets.
- Fireworks can exceed 1.0 intensity by large factors.
- Bloom threshold and radius tuned for bright sparks.
- Eye adaptation avoids washing out the terrain permanently.

## 19. True HDR Display Output

FireworksHDR must support two related but separate HDR paths:

1. Internal HDR rendering: the renderer stores and processes scene color above SDR white.
2. HDR display presentation: the final canvas output is allowed to use the HDR headroom of an HDR-capable display.

Internal HDR rendering is required on every quality tier. Actual HDR display presentation is enabled only when the browser, operating system, GPU, and monitor support it. The app must fall back cleanly to SDR without changing the simulation.

### Current WebGPU HDR Presentation Model

As of July 2026, WebGPU canvas HDR presentation is exposed through `GPUCanvasContext.configure()` using:

- `format: "rgba16float"` for a 16-bit floating-point canvas texture.
- `toneMapping: { mode: "extended" }` to avoid clamping output to SDR `[0, 1]`.
- `colorSpace: "display-p3"` when wide color is desired and supported, otherwise `"srgb"`.

This does not mean the web app directly controls HDMI/DisplayPort HDR metadata, HDR10 mastering metadata, panel peak nits, or final OS compositor behavior. The browser and OS still own final presentation. The simulator's responsibility is to provide a correct extended-range, wide-gamut signal to the WebGPU canvas when available.

### Canvas Configuration Policy

Preferred HDR path:

```ts
const hdrDisplayAvailable =
  window.matchMedia?.("(dynamic-range: high)").matches === true;

const p3Available =
  window.matchMedia?.("(color-gamut: p3)").matches === true;

context.configure({
  device,
  format: "rgba16float",
  colorSpace: p3Available ? "display-p3" : "srgb",
  toneMapping: hdrDisplayAvailable ? { mode: "extended" } : { mode: "standard" },
  alphaMode: "opaque",
  usage: GPUTextureUsage.RENDER_ATTACHMENT,
});
```

Fallback SDR path:

```ts
context.configure({
  device,
  format: navigator.gpu.getPreferredCanvasFormat(),
  colorSpace: p3Available ? "display-p3" : "srgb",
  toneMapping: { mode: "standard" },
  alphaMode: "opaque",
  usage: GPUTextureUsage.RENDER_ATTACHMENT,
});
```

Implementation must treat this as capability-driven:

- Try the HDR canvas configuration during renderer initialization.
- If configuration or first presentation fails, recreate the canvas in SDR mode.
- Reconfigure when `matchMedia("(dynamic-range: high)")` changes.
- Expose the active output mode in the debug UI: `HDR Extended`, `Wide Gamut SDR`, or `sRGB SDR`.
- Do not require HDR mode to run tests or basic demos.

### Internal Render Target Formats

Required formats:

- Main scene color: `rgba16float`.
- Bloom pyramid: `rgba16float`, lower resolution mips.
- Smoke lighting volume: `rgba16float` or packed `rgba16float` 3D texture/storage representation.
- Firework light accumulation: `rgba16float` for normal mode, optional `rgba32float` for debug/reference accumulation.
- Final SDR presentation target: preferred canvas format, usually `bgra8unorm`, when HDR canvas output is unavailable.

`rgba16float` is the default working format because it preserves bright firework values, supports negative-free linear color math, and is practical for bandwidth. Use `rgba32float` only where precision actually improves a debug or accumulation path; it is too expensive as the default full-resolution scene format.

### Color Pipeline

The renderer should use this color pipeline:

1. Author colors in linear scene-referred units.
2. Convert UI-authored colors from sRGB hex into linear working color.
3. Keep firework emission, smoke lighting, water highlights, and bloom in linear HDR.
4. Accumulate bloom from unclamped HDR values.
5. Apply exposure and artistic tone scale in the final post pass.
6. For HDR presentation, output extended-range linear values to the `rgba16float` canvas without clamping to `[0, 1]`.
7. For SDR presentation, tone map and clamp to `[0, 1]`.

The post process must have two output modes:

- `OutputMode.HdrExtended`: preserves display-referred values above SDR white for the HDR canvas.
- `OutputMode.SdrToneMapped`: compresses highlights into SDR and clamps to `[0, 1]`.

### HDR Tone Mapping Requirements

HDR output still needs tone mapping. It should not simply pass unlimited scene values to the canvas, because bright explosions would clip at the display or OS compositor limit.

Required controls:

- `sceneExposure`: global exposure for scene-referred lighting.
- `paperWhiteNits`: SDR reference white target, default 200 nits for user-facing calibration.
- `assumedPeakNits`: display peak estimate, default 600 to 1000 nits when HDR is detected.
- `highlightCompression`: rolloff strength for fireworks.
- `bloomIntensity`: separate artistic bloom control.
- `saturationPreserve`: gamut compression strength to avoid neon hue shifts.

The browser does not currently expose reliable per-display peak nits to normal web content, so `assumedPeakNits` must be user-adjustable. The debug UI should include an HDR calibration view with bright firework bars above SDR white and a slider for peak brightness.

### Wide Gamut Requirements

- Prefer `colorSpace: "display-p3"` when `(color-gamut: p3)` matches.
- Keep authored color palettes in sRGB unless a palette explicitly opts into Display P3.
- Convert source palettes into the renderer's linear working space.
- Avoid blindly saturating all firework colors in P3; gamut expansion should be artistic and controlled.
- Provide a debug toggle that shows out-of-gamut clipping risk for SDR and P3 outputs.

### Bit Depth Requirements

- The HDR canvas path must use `rgba16float`, giving 16-bit floating-point storage per channel for the canvas texture.
- Internal full-resolution HDR color should use `rgba16float`.
- SDR fallback can use the preferred 8-bit canvas format after tone mapping.
- The app cannot guarantee the physical panel is 10-bit, 12-bit, or using a true HDR transport. It can only select the best WebGPU canvas format and extended tone mapping mode available to the browser.
- Dithering should be applied in SDR fallback and optionally in HDR output near dark smoke gradients to reduce banding.

### Validation Requirements

HDR support is acceptable when:

- The app detects dynamic range changes and can reconfigure presentation without restarting.
- On an HDR display/browser combination, sparks and bloom visibly exceed SDR white without crushing all detail.
- On an SDR display, the same show remains correctly tone mapped and does not clip to flat white blobs.
- Wide-gamut output can be toggled or inspected without altering simulation state.
- Screenshots/debug captures clearly label whether they are SDR captures, browser-composited HDR screenshots, or raw HDR buffer readbacks.

### Research References

- W3C WebGPU spec: `GPUCanvasToneMappingMode` and `GPUCanvasConfiguration`: https://www.w3.org/TR/webgpu/#gpucanvastonemappingmode
- MDN: `GPUCanvasContext.configure()` documents `rgba16float`, `colorSpace`, and `toneMapping`: https://developer.mozilla.org/en-US/docs/Web/API/GPUCanvasContext/configure
- Chrome WebGPU 129 notes: HDR canvas presentation through `format: "rgba16float"` and `toneMapping: { mode: "extended" }`: https://developer.chrome.com/blog/new-in-webgpu-129
- Chromium blink-dev intent: WebGPU extended-range canvas shipped as the first HDR canvas feature, with `standard` and `extended` tone mapping modes: https://groups.google.com/a/chromium.org/g/blink-dev/c/rBQIRHUEAe8

## 20. Particle Rendering

### Spark Rendering

- Use point sprites or camera-facing quads.
- Size based on distance, velocity, and brightness.
- Additive or pre-multiplied emissive blending.
- Color cools over lifetime.

### Trail Rendering

- Velocity-aligned streaks for fast sparks.
- Optional trail segment buffer for persistent trails.
- Motion-vector style stretch for cheaper first implementation.

### Ember Rendering

- Smaller, warmer, less bloom.
- Affected more by wind and gravity.
- Can collide with terrain and fade.

### Smoke Billboard Fallback

Even with volumetric smoke, billboard puffs can add high-frequency detail near explosions. They must be GPU spawned and GPU updated.

## 21. Depth, Transparency, and Sorting

Full sorting of millions of particles is expensive. Use a layered strategy:

- Opaque pass: terrain, grass depth prepass, water depth where appropriate.
- Emissive sparks: mostly additive, sorting not required.
- Trails: additive or weighted blended.
- Embers/debris: weighted blended transparency.
- Smoke: volumetric raymarch, no per-particle sorting.
- Optional depth buckets for large translucent sprites.
- Optional GPU radix sort only for selected visible transparent batches.

## 22. Camera and Controls

### User Camera Modes

- Free fly camera.
- Orbit camera around lake.
- Cinematic spline camera.
- Launch-site camera.
- Reflection/waterline camera.
- Debug top-down camera.

### Controls

- Play, pause, restart.
- Timeline scrub.
- Show preset selector.
- Fire single shell.
- Fire barrage.
- Toggle wind visualization.
- Toggle smoke volume visualization.
- Toggle particle pool stats.
- Toggle HDR output mode.
- HDR calibration sliders for exposure, paper white, assumed peak nits, and highlight rolloff.
- Quality tier selector.
- GPU timing panel where supported.

## 23. Show Authoring

### Show Data Format

Shows should be JSON authored on CPU and compiled into fixed-width GPU instructions.

```json
{
  "name": "Lake Finale",
  "seed": 12345,
  "duration": 180.0,
  "events": [
    {
      "time": 4.0,
      "type": "LaunchShell",
      "position": [0, 0, -80],
      "velocity": [0, 110, 18],
      "burst": {
        "type": "BurstChrysanthemum",
        "delay": 2.2,
        "count": 12000,
        "radius": 48,
        "colors": ["#ffcc66", "#ff3355"]
      }
    }
  ]
}
```

### GPU Compilation

The CPU compiler converts authoring JSON into:

- Instruction buffer.
- Pattern table.
- Color palette table.
- Launch site table.
- Optional camera cue table.

The GPU consumes only fixed-width numeric records.

## 24. Quality Tiers

### Low

- 250k particles.
- 64 x 32 x 64 smoke volume.
- 64 x 32 x 64 wind volume.
- Simple water reflections.
- Grass cards only.
- No volumetric clouds.
- Internal `rgba16float` HDR rendering with SDR presentation fallback.

### Medium

- 1m particles.
- 96 x 48 x 96 smoke volume.
- 96 x 48 x 96 wind volume.
- SSR water reflections.
- Near grass blades and far cards.
- Simple clouds.
- HDR extended canvas output when supported.

### High

- 4m particles.
- 128 x 64 x 128 smoke volume.
- 128 x 64 x 128 wind volume.
- Planar lake reflection.
- Dense procedural grass.
- Volumetric clouds with temporal reprojection.
- Display P3 wide-gamut HDR output when supported.

### Ultra

- 8m+ particles where memory allows.
- Cascaded wind/smoke volumes.
- Higher sample smoke raymarch.
- Hybrid water reflections.
- More firework light clusters.
- Higher-resolution bloom and temporal resolve.
- Higher precision optional debug accumulation for HDR validation.

## 25. Performance Targets

### Baseline Targets

- 60 FPS at Medium on strong discrete GPUs.
- 30 FPS at High/Ultra during dense finales.
- Stable frame pacing more important than absolute particle count.
- No CPU frame spikes from particle work.

### GPU Timing Budget at Medium, 60 FPS

- Particle schedule/spawn/update: 2.5 to 5.0 ms.
- Wind and smoke simulation: 1.5 to 4.0 ms.
- Terrain/grass/water: 2.0 to 4.0 ms.
- Particle rendering: 2.0 to 5.0 ms.
- Smoke/cloud rendering: 2.0 to 5.0 ms.
- Post processing: 1.0 to 2.5 ms.
- HDR output conversion, gamut mapping, dithering, and final presentation pass: 0.3 to 1.0 ms.

Dense finale scenes may intentionally run at lower FPS if the visual payoff is high, but quality scaling must recover responsiveness.

## 26. Memory Budget

### Major GPU Resources

- Particle state buffers.
- Spawn queues.
- Visible index buffers.
- Indirect argument buffers.
- Wind volume textures or buffers.
- Smoke density/temperature/velocity volumes.
- HDR color target.
- HDR canvas target when using `rgba16float` presentation.
- Depth target.
- Bloom pyramid.
- Reflection targets.
- Terrain height/material textures.
- Grass cluster buffers.

### Budget Targets

- Low: under 512 MB GPU memory.
- Medium: under 1.5 GB GPU memory.
- High: under 3 GB GPU memory.
- Ultra: hardware dependent, ideally under 6 GB.

## 27. WebGPU Constraints and Practical Notes

- WebGPU requires the CPU to encode and submit command buffers every frame.
- The CPU cannot literally disappear; the goal is no CPU-side simulation work.
- Dynamic unbounded allocation does not exist; all GPU pools need fixed capacities.
- Browser/device limits vary. The app must query limits and choose safe capacities.
- Atomic operations are available but can bottleneck if every particle contends on the same counter.
- Workgroup sizes should be profiled; good defaults are usually 64, 128, or 256 threads depending on pass.
- Storage buffer alignment and bind group limits must drive layout decisions.
- Readbacks are asynchronous and should only be used for diagnostics.
- Timestamp queries may be unavailable or restricted, so timing tools need graceful fallback.
- HDR canvas presentation depends on browser, OS, monitor, and user display settings.
- `rgba16float` canvas output is the required WebGPU HDR presentation target, but browser compositors decide the final physical display signal.
- WebGPU canvas color spaces are currently `srgb` and `display-p3`; Rec. 2020/PQ/HLG mastering output is not the expected canvas path for this project.

## 28. Data-Oriented GPU Design

### Preferred Patterns

- Fixed-capacity pools.
- Ring buffers for instructions and spawns.
- Indirect dispatch and indirect draw where supported.
- Type-specific update kernels when behavior diverges significantly.
- Compact numeric records for GPU instructions.
- Spatial bins for smoke, lights, and culling.
- Deterministic random generation through integer hashes.

### Avoid

- Branch-heavy mega-shaders for all behavior.
- One atomic counter hot spot for every particle operation.
- Oversized per-particle structs with rarely used fields.
- CPU readback-driven decisions.
- Per-frame pipeline or bind group recreation.

## 29. Debug and Visualization Tools

Required debug views:

- Particle pool occupancy.
- Spawn queue occupancy.
- Dropped spawn count.
- Active instruction count.
- Wind vector slices.
- Smoke density slices.
- Smoke temperature slices.
- Light volume slices.
- Terrain LOD view.
- Grass cluster culling view.
- Water reflection debug.
- HDR mode indicator.
- HDR calibration chart.
- SDR clamp heatmap.
- P3 gamut warning overlay.
- GPU timing table.
- Render target inspector.

Required controls:

- Freeze simulation.
- Step one frame.
- Lock random seed.
- Reset GPU buffers.
- Force quality tier.
- Trigger specific firework type.
- Toggle individual passes.

## 30. Acceptance Criteria

The first complete vertical slice is acceptable when:

- A scripted show can schedule multiple fireworks several seconds ahead.
- Firework instructions are uploaded once and triggered on GPU by simulation time.
- At least 1m particles can be active on a capable GPU without CPU particle work.
- Particles move in 3D and are visibly affected by 3D wind.
- Smoke is volumetric, advects through wind, rises, dissipates, and receives firework light.
- Terrain, grass, water, sky, and post processing render together in one scene.
- Lake reflections visibly respond to fireworks.
- Internal scene color and bloom use floating-point HDR render targets.
- HDR-capable browsers can use `rgba16float` canvas output with extended tone mapping.
- SDR fallback uses explicit tone mapping instead of accidental clamping.
- Debug UI shows GPU pool counts and dropped spawn counts.
- Debug UI shows active output dynamic range, color space, exposure, and peak-nits assumption.
- Quality tiers can scale down particle count, smoke resolution, and reflection quality.
- The app avoids per-frame simulation readbacks.

## 31. Implementation Milestones

### Milestone 1: WebGPU Foundation

- Set up TypeScript/Vite/WebGPU project.
- Create device initialization and limit detection.
- Build full-screen canvas, camera, resize handling.
- Add `rgba16float` internal HDR render target, depth target, and tone mapping.
- Add HDR-capable canvas configuration path using `rgba16float`, `display-p3` where available, and `toneMapping: { mode: "extended" }`.
- Add SDR fallback canvas configuration and explicit SDR tone mapper.
- Add dynamic-range and color-gamut detection through media queries.
- Add basic debug UI.

### Milestone 2: GPU Particle Core

- Create fixed-capacity particle buffers.
- Implement spawn queue.
- Implement GPU particle spawn/update.
- Render additive particles with indirect draw count.
- Add deterministic random seeds.
- Prove 250k to 1m active particles.

### Milestone 3: GPU Firework Scheduler

- Define show JSON.
- Compile JSON to fixed-width GPU instruction buffer.
- Implement GPU scheduler compute pass.
- Add shell launch, fuse, and burst expansion.
- Add multiple burst types.

### Milestone 4: Environment Base

- Add terrain mesh and material blending.
- Add night sky and fog.
- Add lake water shader.
- Add simple reflection approximation.
- Add initial grass renderer.

### Milestone 5: 3D Wind

- Add 3D wind volume.
- Implement curl noise and gusts.
- Couple particles to wind by type.
- Add wind debug slices and vector display.

### Milestone 6: Volumetric Smoke

- Add smoke density, temperature, and velocity volumes.
- Inject smoke from shells and bursts.
- Advect smoke through wind.
- Raymarch smoke with lighting.
- Add temporal jitter/reprojection if needed.

### Milestone 7: Lighting and Reflections

- Build firework light clusters.
- Inject light into smoke/fog volume.
- Light terrain, grass, and water from fireworks.
- Upgrade water reflection to SSR or planar reflection.
- Add bloom and exposure tuning.
- Add HDR calibration view, paper-white control, assumed peak-nits control, and gamut/clamp debug overlays.

### Milestone 8: Scale and Polish

- Add culling, binning, and draw compaction.
- Add quality tiers.
- Add GPU timings.
- Optimize memory layout.
- Add show presets and cinematic cameras.
- Validate 1m, 4m, and hardware-dependent Ultra tiers.

## 32. Initial Repository Shape

Recommended source layout:

```text
FireworksHDR/
  FIREWORKS_HDR_SPEC.md
  package.json
  index.html
  src/
    main.ts
    app/
      WebGpuApp.ts
      Camera.ts
      Quality.ts
      ShowCompiler.ts
    gpu/
      Device.ts
      Buffers.ts
      Pipelines.ts
      BindGroups.ts
      RenderTargets.ts
      HdrOutput.ts
    simulation/
      FireworkInstructions.ts
      ParticleSystem.ts
      WindSystem.ts
      SmokeSystem.ts
      LightVolume.ts
    render/
      EnvironmentRenderer.ts
      ParticleRenderer.ts
      SmokeRenderer.ts
      WaterRenderer.ts
      GrassRenderer.ts
      PostProcess.ts
    shaders/
      common.wgsl
      particles_spawn.wgsl
      particles_update.wgsl
      particles_render.wgsl
      scheduler.wgsl
      wind.wgsl
      smoke_sim.wgsl
      smoke_render.wgsl
      terrain.wgsl
      grass.wgsl
      water.wgsl
      post.wgsl
    shows/
      lake-finale.json
      stress-test.json
```

## 33. Future Extensions

- GPU-authored show editor timeline.
- Audio-reactive fireworks.
- MIDI or OSC show control.
- Networked synchronized viewing.
- Offline high-quality capture mode.
- Weather presets.
- Rain interacting with smoke and water.
- Procedural launch barges.
- VR or stereoscopic mode if WebGPU/browser support is practical.
- Exportable show recordings.
- HDR screenshot/export experiments using browser-supported HDR image paths when available.

## 34. Definition of Done for the Project

The project is done when it can run an authored multi-minute fireworks show over a high-quality lake environment with GPU-driven scheduling, millions of particles on capable hardware, volumetric smoke in 3D wind, HDR lighting, true floating-point HDR rendering, HDR canvas presentation on capable displays, SDR fallback tone mapping, terrain, grass, water reflections, clouds, debug tooling, quality tiers, and repeatable deterministic playback without CPU particle simulation.
