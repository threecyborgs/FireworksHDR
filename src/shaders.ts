export const computeShader = /* wgsl */ `
struct Frame {
  time: f32,
  deltaTime: f32,
  previousTime: f32,
  particleCapacity: u32,
  instructionCount: u32,
  maxSpawnPerInstruction: u32,
  resetToken: u32,
  _pad0: u32,
  cameraPosition: vec4f,
};

struct Instruction {
  fireTime: f32,
  instructionType: u32,
  seed: u32,
  flags: u32,
  position: vec4f,
  velocity: vec4f,
  orientation: vec4f,
  colorA: vec4f,
  colorB: vec4f,
  params0: vec4f,
  params1: vec4f,
  params2: vec4f,
  params3: vec4f,
};

struct Particle {
  positionLife: vec4f,
  velocityAge: vec4f,
  colorSize: vec4f,
  aux: vec4f,
};

struct Counters {
  allocated: atomic<u32>,
  dropped: atomic<u32>,
  spawned: atomic<u32>,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> instructions: array<Instruction>;
@group(0) @binding(2) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(3) var<storage, read_write> counters: Counters;

fn hash1(value: u32) -> u32 {
  var x = value;
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

fn rand01(seed: u32) -> f32 {
  return f32(hash1(seed) & 0x00ffffffu) / 16777215.0;
}

fn randomUnit(seed: u32) -> vec3f {
  let z = rand01(seed) * 2.0 - 1.0;
  let a = rand01(seed + 17u) * 6.28318530718;
  let r = sqrt(max(0.0, 1.0 - z * z));
  return vec3f(cos(a) * r, z, sin(a) * r);
}

fn windAt(position: vec3f, time: f32) -> vec3f {
  let gust = vec3f(
    sin(position.z * 0.018 + time * 0.42),
    sin(position.x * 0.013 + position.z * 0.017 + time * 0.31) * 0.36,
    cos(position.x * 0.016 - time * 0.37)
  );
  let curl = vec3f(
    sin(position.y * 0.041 + position.z * 0.022 + time),
    cos(position.x * 0.029 + position.z * 0.026 + time * 0.77),
    sin(position.x * 0.024 - position.y * 0.033 - time * 0.64)
  );
  return vec3f(5.5, 0.45, -1.6) + gust * 2.2 + curl * 1.4;
}

@compute @workgroup_size(1)
fn reset(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x == 0u && frame.resetToken != 0u) {
    atomicStore(&counters.allocated, 0u);
    atomicStore(&counters.dropped, 0u);
    atomicStore(&counters.spawned, 0u);
  }
}

@compute @workgroup_size(16, 16, 1)
fn spawn(@builtin(global_invocation_id) gid: vec3u) {
  let instructionIndex = gid.x;
  let spawnIndex = gid.y;
  if (instructionIndex >= frame.instructionCount || spawnIndex >= frame.maxSpawnPerInstruction) {
    return;
  }

  let instruction = instructions[instructionIndex];
  let isEventActive = instruction.fireTime > frame.previousTime && instruction.fireTime <= frame.time;
  let requested = min(u32(instruction.params0.y), frame.maxSpawnPerInstruction);
  if (!isEventActive || spawnIndex >= requested) {
    return;
  }

  let slot = atomicAdd(&counters.allocated, 1u);
  if (slot >= frame.particleCapacity) {
    _ = atomicAdd(&counters.dropped, 1u);
    return;
  }

  let seed = instruction.seed + spawnIndex * 747796405u + instructionIndex * 2891336453u;
  let dir = randomUnit(seed);
  let speed = instruction.velocity.w * mix(0.42, 1.0, rand01(seed + 41u));
  let life = instruction.params0.z * mix(0.55, 1.25, rand01(seed + 97u));
  let colorMix = rand01(seed + 131u);
  let color = mix(instruction.colorA.rgb, instruction.colorB.rgb, colorMix) * instruction.colorA.a;
  let radius = instruction.params0.x;
  let shellOffset = dir * radius * rand01(seed + 223u) * 0.08;

  particles[slot].positionLife = vec4f(instruction.position.xyz + shellOffset, life);
  particles[slot].velocityAge = vec4f(instruction.velocity.xyz + dir * speed, 0.0);
  particles[slot].colorSize = vec4f(color, instruction.params0.w * mix(0.55, 1.6, rand01(seed + 311u)));
  particles[slot].aux = vec4f(f32(instruction.instructionType), f32(seed & 65535u), instruction.params1.z, 1.0);
  _ = atomicAdd(&counters.spawned, 1u);
}

@compute @workgroup_size(256)
fn update(@builtin(global_invocation_id) gid: vec3u) {
  let index = gid.x;
  if (index >= frame.particleCapacity) {
    return;
  }

  var p = particles[index];
  if (p.positionLife.w <= 0.0) {
    return;
  }

  let dt = min(frame.deltaTime, 0.033);
  let wind = windAt(p.positionLife.xyz, frame.time);
  let smokeLift = p.aux.z * 1.7;
  let drag = 0.985 - clamp(p.aux.z * 0.03, 0.0, 0.12);
  var velocity = p.velocityAge.xyz;
  velocity += vec3f(0.0, -9.8, 0.0) * dt * 0.38;
  velocity += wind * dt * mix(0.08, 0.48, clamp(p.aux.z, 0.0, 1.0));
  velocity += vec3f(0.0, smokeLift, 0.0) * dt;
  velocity *= pow(drag, dt * 60.0);

  var position = p.positionLife.xyz + velocity * dt;
  if (position.y < 1.2) {
    position.y = 1.2;
    velocity.y = abs(velocity.y) * 0.16;
    velocity.xz *= 0.72;
  }

  let age = p.velocityAge.w + dt;
  let remaining = p.positionLife.w - dt;
  let fade = smoothstep(0.0, 0.5, remaining);

  p.positionLife = vec4f(position, remaining);
  p.velocityAge = vec4f(velocity, age);
  p.colorSize.rgb *= mix(0.988, 0.998, fade);
  p.colorSize.a *= mix(0.995, 1.002, p.aux.z);

  if (remaining <= 0.0) {
    p.positionLife.w = 0.0;
  }
  particles[index] = p;
}
`;

export const renderShader = /* wgsl */ `
struct Frame {
  time: f32,
  deltaTime: f32,
  previousTime: f32,
  particleCapacity: u32,
  instructionCount: u32,
  maxSpawnPerInstruction: u32,
  resetToken: u32,
  _pad0: u32,
  cameraPosition: vec4f,
};

struct Particle {
  positionLife: vec4f,
  velocityAge: vec4f,
  colorSize: vec4f,
  aux: vec4f,
};

struct VertexOut {
  @builtin(position) clipPosition: vec4f,
  @location(0) color: vec4f,
  @location(1) local: vec2f,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

fn cameraBasis() -> mat3x3f {
  let eye = frame.cameraPosition.xyz;
  let focusPoint = vec3f(0.0, 42.0, 0.0);
  let forward = normalize(focusPoint - eye);
  let right = normalize(cross(forward, vec3f(0.0, 1.0, 0.0)));
  let up = cross(right, forward);
  return mat3x3f(right, up, forward);
}

fn project(position: vec3f) -> vec4f {
  let basis = cameraBasis();
  let view = position - frame.cameraPosition.xyz;
  let camera = vec3f(dot(view, basis[0]), dot(view, basis[1]), dot(view, basis[2]));
  let z = max(camera.z, 0.1);
  let aspect = 16.0 / 9.0;
  let focal = 1.25;
  return vec4f((camera.x * focal / aspect) / z, (camera.y * focal) / z, 1.0 - 80.0 / (z + 80.0), 1.0);
}

@vertex
fn vs(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instanceIndex: u32) -> VertexOut {
  let corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0),
    vec2f(1.0, -1.0),
    vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0),
    vec2f(1.0, -1.0),
    vec2f(1.0, 1.0)
  );

  let p = particles[instanceIndex];
  if (!(p.positionLife.w > 0.0)) {
    var empty: VertexOut;
    empty.clipPosition = vec4f(2.0, 2.0, 0.0, 1.0);
    empty.color = vec4f(0.0);
    empty.local = vec2f(0.0);
    return empty;
  }

  let lifeVisible = 1.0;
  let corner = corners[vertexIndex];
  let basis = cameraBasis();
  let size = p.colorSize.a * (1.0 + clamp(length(p.velocityAge.xyz) * 0.014, 0.0, 2.2));
  let world = p.positionLife.xyz + (basis[0] * corner.x + basis[1] * corner.y) * size;

  var out: VertexOut;
  out.clipPosition = project(world);
  out.color = vec4f(p.colorSize.rgb, lifeVisible);
  out.local = corner;
  return out;
}

@fragment
fn fs(input: VertexOut) -> @location(0) vec4f {
  let d = dot(input.local, input.local);
  let core = exp(-d * 2.8);
  let halo = exp(-d * 0.75) * 0.42;
  let alpha = smoothstep(1.2, 0.0, d) * input.color.a;
  let color = input.color.rgb * (core * 1.9 + halo);
  return vec4f(color * alpha, alpha);
}
`;

export const compositeShader = /* wgsl */ `
struct CompositeFrame {
  time: f32,
  outputMode: f32,
  exposure: f32,
  paperWhite: f32,
  burstAge: f32,
  burstSeed: f32,
  _pad0: f32,
  _pad1: f32,
};

@group(0) @binding(0) var hdrTexture: texture_2d<f32>;
@group(0) @binding(1) var hdrSampler: sampler;
@group(0) @binding(2) var<uniform> frame: CompositeFrame;

struct VertexOut {
  @builtin(position) clipPosition: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vertexIndex: u32) -> VertexOut {
  let pos = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0)
  );
  var out: VertexOut;
  out.clipPosition = vec4f(pos[vertexIndex], 0.0, 1.0);
  out.uv = pos[vertexIndex] * 0.5 + vec2f(0.5);
  return out;
}

fn acesApprox(color: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((color * (a * color + b)) / (color * (c * color + d) + e), vec3f(0.0), vec3f(1.0));
}

fn hashFloat(value: f32) -> f32 {
  return fract(sin(value * 127.1) * 43758.5453123);
}

fn fireworkLayer(uv: vec2f, center: vec2f, age: f32, seed: f32, baseColor: vec3f) -> vec3f {
  let toPixel = uv - center;
  let dist = length(toPixel);
  let angle = atan2(toPixel.y, toPixel.x);
  let burstWindow = smoothstep(0.02, 0.18, age) * (1.0 - smoothstep(1.65, 2.65, age));
  let radius = age * 0.28;
  let ring = exp(-pow((dist - radius) / 0.018, 2.0));
  let core = exp(-dist * dist * 180.0) * (1.0 - smoothstep(0.0, 0.42, age));
  let spokeWave = 0.55 + 0.45 * sin(angle * (15.0 + hashFloat(seed) * 10.0) + seed * 4.0);
  let sparkle = step(0.74, hashFloat(floor(angle * 24.0) + floor(dist * 180.0) + seed * 19.0 + floor(age * 20.0)));
  let trails = ring * (0.38 + spokeWave * 0.82) + sparkle * ring * 1.6 + core * 2.4;
  let smoke = exp(-pow((dist - radius * 0.62) / 0.09, 2.0)) * burstWindow * 0.12;
  return baseColor * trails * burstWindow * 6.0 + vec3f(0.26, 0.31, 0.34) * smoke;
}

@fragment
fn fs(input: VertexOut) -> @location(0) vec4f {
  let uv = vec2f(input.uv.x, 1.0 - input.uv.y);
  var color = textureSample(hdrTexture, hdrSampler, uv).rgb * frame.exposure;

  let horizon = smoothstep(0.0, 0.85, uv.y);
  let sky = mix(vec3f(0.035, 0.055, 0.095), vec3f(0.11, 0.16, 0.24), horizon);
  let stars = step(0.997, hashFloat(floor(uv.x * 420.0) + floor(uv.y * 260.0) * 17.0)) * smoothstep(0.45, 0.95, uv.y);
  let mountainLine = 0.37 + sin(uv.x * 17.0 + frame.time * 0.03) * 0.028 + sin(uv.x * 41.0) * 0.012;
  let mountainMask = smoothstep(mountainLine + 0.018, mountainLine - 0.018, uv.y);
  let lakeMask = 1.0 - smoothstep(0.28, 0.43, uv.y);
  let reflection = textureSample(hdrTexture, hdrSampler, vec2f(uv.x, 1.0 - uv.y)).rgb * 0.28;
  let wave = sin(uv.x * 90.0 + frame.time * 0.8) * 0.008 + sin(uv.x * 31.0 - frame.time * 0.3) * 0.012;
  let lake = vec3f(0.025, 0.075, 0.105) + vec3f(0.035, 0.05, 0.055) * smoothstep(0.0, 0.35, uv.y + wave) + reflection;
  let grassBand = smoothstep(0.27, 0.35, uv.y) * (1.0 - smoothstep(0.38, 0.48, uv.y));
  var background = mix(sky + stars * vec3f(0.7, 0.78, 1.0), lake, lakeMask);
  background = mix(background, vec3f(0.018, 0.046, 0.028), mountainMask * (1.0 - lakeMask));
  background += vec3f(0.02, 0.055, 0.024) * grassBand;
  color += background;

  let manualAge = frame.burstAge;
  color += fireworkLayer(uv, vec2f(0.50, 0.62), manualAge, frame.burstSeed + 1.0, vec3f(1.0, 0.46, 0.22));
  color += fireworkLayer(uv, vec2f(0.38, 0.57), manualAge - 0.16, frame.burstSeed + 3.0, vec3f(0.28, 0.72, 1.0));
  color += fireworkLayer(uv, vec2f(0.62, 0.55), manualAge - 0.28, frame.burstSeed + 5.0, vec3f(1.0, 0.22, 0.48));

  let autoAge = fract(frame.time * 0.22) * 2.7;
  let autoCenter = vec2f(0.24 + hashFloat(floor(frame.time * 0.22) + 2.0) * 0.52, 0.52 + hashFloat(floor(frame.time * 0.22) + 8.0) * 0.28);
  color += fireworkLayer(uv, autoCenter, autoAge, floor(frame.time * 0.22) + 12.0, vec3f(0.65, 1.0, 0.56)) * 0.72;

  let glow = max(max(color.r, color.g), color.b);
  color += color * smoothstep(1.0, 8.0, glow) * 0.18;

  if (frame.outputMode < 0.5) {
    color = acesApprox(color);
  } else {
    color = color / (vec3f(1.0) + color / vec3f(9.0));
  }

  return vec4f(color, 1.0);
}
`;
