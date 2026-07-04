import * as THREE from "three";

type Quality = "low" | "medium" | "high";

export type RuntimeParams = {
  windX: number;
  windY: number;
  windZ: number;
  smokeDensity: number;
  smokeExtinction: number;
  windFlow: number;
  volumeLight: number;
};

type SpitterEvent = {
  start: number;
  end: number;
  nextEmit: number;
  origin: THREE.Vector3;
  velocity: THREE.Vector3;
  colorA: THREE.Color;
  colorB: THREE.Color;
  rate: number;
  batchSize: number;
};

type PendingVolumetricBurst = {
  origin: THREE.Vector3;
  birth: number;
  colorA: THREE.Color;
  colorB: THREE.Color;
  scale: number;
};

type PendingLaunchSmoke = {
  origin: THREE.Vector3;
  birth: number;
  color: THREE.Color;
};

type FireworkRecipe = {
  key: string;
  name: string;
  colorA: number;
  colorB: number;
  count: number;
  fuse: number;
  lift: number;
  range: number;
  lateral: number;
  trail: "none" | "first" | "all";
  behavior: 0 | 2 | 3;
  secondaryBursts: number;
  salvos: number;
  delay: number;
};

const maxVolumeEvents = 12;
const maxVolumetricLights = 6;
const volumeRaymarchSteps = 8;

const particleCounts: Record<Quality, number> = {
  low: 60_000,
  medium: 140_000,
  high: 1_048_576,
};

const palette = [
  new THREE.Color(1.0, 0.42, 0.16),
  new THREE.Color(0.18, 0.65, 1.0),
  new THREE.Color(1.0, 0.14, 0.34),
  new THREE.Color(0.48, 1.0, 0.42),
  new THREE.Color(1.0, 0.86, 0.25),
  new THREE.Color(0.62, 0.34, 1.0),
  new THREE.Color(0.94, 0.96, 1.0),
];

const keyRecipes: FireworkRecipe[] = [
  { key: "A", name: "Amber Crown", colorA: 0, colorB: 4, count: 7200, fuse: 1.04, lift: 142, range: -138, lateral: -18, trail: "all", behavior: 0, secondaryBursts: 1, salvos: 1, delay: 0 },
  { key: "B", name: "Blue Willow", colorA: 1, colorB: 6, count: 8200, fuse: 1.22, lift: 154, range: -154, lateral: 14, trail: "first", behavior: 0, secondaryBursts: 2, salvos: 1, delay: 0 },
  { key: "C", name: "Crimson Peony", colorA: 2, colorB: 0, count: 7600, fuse: 1.08, lift: 148, range: -146, lateral: 0, trail: "all", behavior: 0, secondaryBursts: 0, salvos: 2, delay: 0.12 },
  { key: "D", name: "Double Dahlia", colorA: 5, colorB: 3, count: 6200, fuse: 1.18, lift: 152, range: -150, lateral: -12, trail: "first", behavior: 0, secondaryBursts: 2, salvos: 2, delay: 0.16 },
  { key: "E", name: "Emerald Spitter", colorA: 3, colorB: 4, count: 6600, fuse: 1.12, lift: 146, range: -142, lateral: 18, trail: "all", behavior: 2, secondaryBursts: 1, salvos: 1, delay: 0 },
  { key: "F", name: "Frost Bloom", colorA: 4, colorB: 1, count: 4800, fuse: 0.96, lift: 132, range: -130, lateral: 0, trail: "none", behavior: 2, secondaryBursts: 0, salvos: 1, delay: 0 },
  { key: "G", name: "Gold Chrysanthemum", colorA: 4, colorB: 0, count: 9400, fuse: 1.32, lift: 164, range: -160, lateral: 8, trail: "all", behavior: 0, secondaryBursts: 3, salvos: 1, delay: 0 },
  { key: "H", name: "Hydra Splitter", colorA: 1, colorB: 5, count: 6400, fuse: 1.14, lift: 150, range: -156, lateral: -22, trail: "first", behavior: 3, secondaryBursts: 2, salvos: 1, delay: 0 },
  { key: "I", name: "Ice Palm", colorA: 6, colorB: 1, count: 7000, fuse: 1.2, lift: 156, range: -148, lateral: 4, trail: "all", behavior: 0, secondaryBursts: 1, salvos: 1, delay: 0 },
  { key: "J", name: "Jade Ladder", colorA: 3, colorB: 1, count: 4300, fuse: 0.92, lift: 128, range: -136, lateral: -16, trail: "all", behavior: 2, secondaryBursts: 0, salvos: 3, delay: 0.11 },
  { key: "K", name: "Kaleidoscope", colorA: 5, colorB: 2, count: 7600, fuse: 1.1, lift: 144, range: -150, lateral: 0, trail: "first", behavior: 3, secondaryBursts: 3, salvos: 2, delay: 0.09 },
  { key: "L", name: "Lavender Rain", colorA: 5, colorB: 6, count: 6000, fuse: 1.28, lift: 160, range: -158, lateral: 20, trail: "none", behavior: 0, secondaryBursts: 2, salvos: 1, delay: 0 },
  { key: "M", name: "Magenta Mines", colorA: 2, colorB: 5, count: 5200, fuse: 0.86, lift: 118, range: -122, lateral: -8, trail: "all", behavior: 2, secondaryBursts: 0, salvos: 4, delay: 0.08 },
  { key: "N", name: "Neon Nest", colorA: 1, colorB: 3, count: 7800, fuse: 1.16, lift: 150, range: -152, lateral: 10, trail: "first", behavior: 3, secondaryBursts: 1, salvos: 2, delay: 0.14 },
  { key: "O", name: "Opal Ring", colorA: 6, colorB: 4, count: 8600, fuse: 1.26, lift: 158, range: -150, lateral: 0, trail: "all", behavior: 0, secondaryBursts: 2, salvos: 1, delay: 0 },
  { key: "P", name: "Purple Pistil", colorA: 5, colorB: 0, count: 7200, fuse: 1.02, lift: 140, range: -146, lateral: -20, trail: "first", behavior: 2, secondaryBursts: 1, salvos: 1, delay: 0 },
  { key: "Q", name: "Quick Crackle", colorA: 4, colorB: 6, count: 3800, fuse: 0.78, lift: 112, range: -118, lateral: 18, trail: "none", behavior: 3, secondaryBursts: 1, salvos: 5, delay: 0.055 },
  { key: "R", name: "Ruby Ring", colorA: 2, colorB: 4, count: 8400, fuse: 1.24, lift: 158, range: -164, lateral: 12, trail: "all", behavior: 0, secondaryBursts: 3, salvos: 1, delay: 0 },
  { key: "S", name: "Silver Strobe", colorA: 6, colorB: 1, count: 6800, fuse: 1.0, lift: 138, range: -140, lateral: -10, trail: "all", behavior: 3, secondaryBursts: 0, salvos: 2, delay: 0.1 },
  { key: "T", name: "Tri Color", colorA: 0, colorB: 3, count: 5200, fuse: 1.1, lift: 146, range: -148, lateral: 0, trail: "first", behavior: 0, secondaryBursts: 1, salvos: 3, delay: 0.13 },
  { key: "U", name: "Ultraviolet Umbrella", colorA: 5, colorB: 1, count: 9000, fuse: 1.34, lift: 166, range: -166, lateral: -4, trail: "all", behavior: 0, secondaryBursts: 2, salvos: 1, delay: 0 },
  { key: "V", name: "Verdant Vortex", colorA: 3, colorB: 5, count: 7000, fuse: 1.18, lift: 152, range: -154, lateral: 22, trail: "first", behavior: 3, secondaryBursts: 2, salvos: 1, delay: 0 },
  { key: "W", name: "White Willow", colorA: 6, colorB: 4, count: 9800, fuse: 1.38, lift: 170, range: -172, lateral: 0, trail: "all", behavior: 0, secondaryBursts: 3, salvos: 1, delay: 0 },
  { key: "X", name: "X Cross", colorA: 1, colorB: 2, count: 5600, fuse: 1.04, lift: 142, range: -144, lateral: 26, trail: "all", behavior: 2, secondaryBursts: 1, salvos: 2, delay: 0.02 },
  { key: "Y", name: "Yellow Swarm", colorA: 4, colorB: 3, count: 4600, fuse: 0.98, lift: 132, range: -138, lateral: -24, trail: "none", behavior: 2, secondaryBursts: 0, salvos: 4, delay: 0.09 },
  { key: "Z", name: "Zenith Finale", colorA: 0, colorB: 6, count: 11000, fuse: 1.42, lift: 176, range: -178, lateral: 0, trail: "all", behavior: 3, secondaryBursts: 4, salvos: 2, delay: 0.16 },
];

const recipeByKey = new Map(keyRecipes.map((recipe) => [recipe.key, recipe]));

export class ThreeFireworksScene {
  private readonly host: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(54, 1, 0.1, 1800);
  private readonly postScene = new THREE.Scene();
  private readonly postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly clock = new THREE.Clock();
  private readonly rayOrigin = new THREE.Vector3();
  private readonly particleUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1.0 },
    uWind: { value: new THREE.Vector3(8.0, 4.0, -8.0) },
  };
  private readonly runtimeParams: RuntimeParams = {
    windX: 8.0,
    windY: 4.0,
    windZ: -8.0,
    smokeDensity: 0.95,
    smokeExtinction: 0.9,
    windFlow: 2.2,
    volumeLight: 0.78,
  };

  private geometry!: THREE.BufferGeometry;
  private particles!: THREE.Points;
  private smoke!: THREE.Points;
  private particleDeaths = new Float32Array(0);
  private dockLaunchPoint = new THREE.Vector3(0, -4, 18);
  private sceneTarget!: THREE.WebGLRenderTarget;
  private ssrMaterial!: THREE.ShaderMaterial;
  private capacity = particleCounts.high;
  private cursor = 0;
  private animationId = 0;
  private autoLaunchEnabled = true;
  private nextAutoLaunchTime = 0;
  private spitterEvents: SpitterEvent[] = [];
  private pendingVolumetricBursts: PendingVolumetricBurst[] = [];
  private pendingLaunchSmoke: PendingLaunchSmoke[] = [];
  private volumeEventCursor = 0;
  private volumetricLightCursor = 0;
  private readonly smokeOrigins = Array.from({ length: maxVolumeEvents }, () => new THREE.Vector4(0, -9999, 0, -1000));
  private readonly smokeVelocities = Array.from({ length: maxVolumeEvents }, () => new THREE.Vector4());
  private readonly smokeColors = Array.from({ length: maxVolumeEvents }, () => new THREE.Vector4());
  private readonly smokeParams = Array.from({ length: maxVolumeEvents }, () => new THREE.Vector4());
  private readonly lightOrigins = Array.from({ length: maxVolumetricLights }, () => new THREE.Vector4(0, -9999, 0, -1000));
  private readonly lightColors = Array.from({ length: maxVolumetricLights }, () => new THREE.Vector4());
  private readonly lightParams = Array.from({ length: maxVolumetricLights }, () => new THREE.Vector4());

  constructor(host: HTMLElement) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(1.0);
    this.renderer.setClearColor(0x020713, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.86;
    this.renderer.domElement.className = "three-scene";
    this.host.appendChild(this.renderer.domElement);

    this.buildEnvironment();
    this.createParticleSystem(this.capacity);
    this.createScreenSpaceReflectionPass();
    this.seedShow();
    this.resize();
    window.addEventListener("resize", this.resize);
    this.animate();
  }

  dispose() {
    cancelAnimationFrame(this.animationId);
    window.removeEventListener("resize", this.resize);
    this.geometry.dispose();
    this.sceneTarget.dispose();
    this.ssrMaterial.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  setQuality(quality: Quality) {
    const nextCapacity = particleCounts[quality];
    if (nextCapacity === this.capacity) return;
    this.capacity = nextCapacity;
    this.scene.remove(this.particles);
    this.scene.remove(this.smoke);
    this.geometry.dispose();
    this.createParticleSystem(this.capacity);
    this.seedShow();
  }

  setRuntimeParams(params: Partial<RuntimeParams>) {
    Object.assign(this.runtimeParams, params);
    this.particleUniforms.uWind.value.set(this.runtimeParams.windX, this.runtimeParams.windY, this.runtimeParams.windZ);
    if (!this.ssrMaterial) return;
    this.ssrMaterial.uniforms.uVolumeWind.value.set(this.runtimeParams.windX, this.runtimeParams.windY, this.runtimeParams.windZ);
    this.ssrMaterial.uniforms.uSmokeDensityScale.value = this.runtimeParams.smokeDensity;
    this.ssrMaterial.uniforms.uSmokeExtinctionScale.value = this.runtimeParams.smokeExtinction;
    this.ssrMaterial.uniforms.uWindFlowStrength.value = this.runtimeParams.windFlow;
    this.ssrMaterial.uniforms.uVolumeLightScale.value = this.runtimeParams.volumeLight;
  }

  triggerBurst() {
    const now = this.clock.getElapsedTime();
    const launchA = this.dockLaunchPoint.clone().add(new THREE.Vector3(-3.4, 0, 0));
    const launchB = this.dockLaunchPoint.clone().add(new THREE.Vector3(3.4, 0, 0));
    const launchC = this.dockLaunchPoint.clone().add(new THREE.Vector3(0, 0, -2.2));
    this.spawnInvisibleProjectileFirework({
      launch: launchA,
      velocity: new THREE.Vector3(18, 156, -148),
      birth: now + 0.02,
      fuse: 1.18,
      trail: true,
      count: 16_000,
      behavior: 0,
      colorA: palette[0],
      colorB: palette[1],
      secondaryBursts: 2,
    });
    this.spawnInvisibleProjectileFirework({
      launch: launchB,
      velocity: new THREE.Vector3(-20, 146, -154),
      birth: now + 0.16,
      fuse: 1.12,
      trail: false,
      count: 11_000,
      behavior: 2,
      colorA: palette[2],
      colorB: palette[5],
      secondaryBursts: 1,
    });
    this.spawnInvisibleProjectileFirework({
      launch: launchC,
      velocity: new THREE.Vector3(4, 166, -162),
      birth: now + 0.28,
      fuse: 1.26,
      trail: true,
      count: 12_000,
      behavior: 3,
      colorA: palette[3],
      colorB: palette[4],
      secondaryBursts: 3,
    });
  }

  triggerKeyFirework(key: string): string | undefined {
    const recipe = recipeByKey.get(key.toUpperCase());
    if (!recipe) return undefined;

    const now = this.clock.getElapsedTime();
    this.launchRecipe(recipe, now);

    return `${recipe.key} ${recipe.name}`;
  }

  setAutoLaunchEnabled(enabled: boolean) {
    this.autoLaunchEnabled = enabled;
    if (enabled) {
      this.nextAutoLaunchTime = Math.min(this.nextAutoLaunchTime, this.clock.getElapsedTime() + 0.35);
    }
  }

  private launchRecipe(recipe: FireworkRecipe, now: number) {
    const centerOffset = -((recipe.salvos - 1) * 0.5);
    const placement = this.randomKeyPlacement(recipe);
    for (let salvo = 0; salvo < recipe.salvos; salvo += 1) {
      const step = centerOffset + salvo;
      const mortarX = THREE.MathUtils.clamp(recipe.lateral * 0.08 + placement.launchX + step * 2.4, -6.2, 6.2);
      const launch = this.dockLaunchPoint.clone().add(new THREE.Vector3(mortarX, 0, -Math.abs(step) * 1.25));
      const directionSign = recipe.key === "X" ? (salvo % 2 === 0 ? -1 : 1) : 1;
      const velocity = new THREE.Vector3(
        recipe.lateral + placement.lateral + step * 12 * directionSign,
        recipe.lift + placement.lift + Math.sin((salvo + 1) * 1.7) * 7,
        recipe.range + placement.range - Math.abs(step) * 8,
      );
      this.spawnInvisibleProjectileFirework({
        launch,
        velocity,
        birth: now + 0.035 + salvo * recipe.delay,
        fuse: recipe.fuse + (salvo % 2) * 0.08,
        trail: recipe.trail === "all" || (recipe.trail === "first" && salvo === 0),
        count: Math.floor(recipe.count / Math.max(1, recipe.salvos) * (recipe.key === "Z" ? 1.0 : 0.92)),
        behavior: recipe.behavior,
        colorA: palette[(recipe.colorA + salvo) % palette.length],
        colorB: palette[(recipe.colorB + salvo * 2) % palette.length],
        secondaryBursts: Math.max(0, recipe.secondaryBursts - (recipe.salvos > 2 && salvo > 0 ? 1 : 0)),
      });
    }
  }

  private randomKeyPlacement(recipe: FireworkRecipe) {
    const widePattern = recipe.salvos > 2 || recipe.secondaryBursts > 2;
    const lateralSpread = widePattern ? 22 : 30;
    const rangeSpread = widePattern ? 18 : 28;
    return {
      launchX: (Math.random() - 0.5) * 5.0,
      lateral: (Math.random() - 0.5) * lateralSpread,
      lift: (Math.random() - 0.35) * 18,
      range: (Math.random() - 0.45) * rangeSpread,
    };
  }

  private updateAutoLaunch(time: number) {
    if (!this.autoLaunchEnabled) return;
    if (this.nextAutoLaunchTime <= 0) {
      this.nextAutoLaunchTime = time + 0.55;
    }
    let launches = 0;
    while (time >= this.nextAutoLaunchTime && launches < 4) {
      const sequenceRoll = Math.random();
      const launchCount = sequenceRoll > 0.9 ? 4 : sequenceRoll > 0.68 ? 2 + Math.floor(Math.random() * 2) : 1;
      const spacing = 0.13 + Math.random() * 0.22;
      for (let i = 0; i < launchCount; i += 1) {
        const recipe = this.randomAutoRecipe(i, launchCount);
        this.launchRecipe(recipe, time + i * spacing);
      }
      const finaleGap = launchCount >= 3 ? 1.45 + Math.random() * 1.2 : 0.72 + Math.random() * 1.35;
      this.nextAutoLaunchTime = time + finaleGap;
      launches += launchCount;
    }
  }

  private randomAutoRecipe(sequenceIndex: number, sequenceCount: number): FireworkRecipe {
    const finaleKeys = ["G", "O", "R", "U", "W", "Z"];
    const activeKeys = ["E", "F", "H", "J", "K", "N", "Q", "V", "X", "Y"];
    const elegantKeys = ["A", "B", "C", "D", "I", "L", "M", "P", "S", "T"];
    let pool = elegantKeys;
    const roll = Math.random();
    if (sequenceCount >= 3 && sequenceIndex === sequenceCount - 1) {
      pool = finaleKeys;
    } else if (roll > 0.72) {
      pool = activeKeys;
    } else if (roll > 0.5) {
      pool = finaleKeys;
    }
    const key = pool[Math.floor(Math.random() * pool.length)];
    return recipeByKey.get(key) ?? keyRecipes[Math.floor(Math.random() * keyRecipes.length)];
  }

  private buildEnvironment() {
    this.scene.fog = new THREE.FogExp2(0x07111f, 0.0038);
    this.camera.position.set(0, 56, 170);
    this.camera.lookAt(0, 40, -135);

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(900, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = normalize(world.xyz);
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: `
          varying vec3 vWorld;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
          void main() {
            float h = clamp(vWorld.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 sky = mix(vec3(0.006, 0.012, 0.026), vec3(0.045, 0.075, 0.13), h);
            vec2 cell = floor(gl_FragCoord.xy * 0.42);
            float star = step(0.9965, hash(cell)) * smoothstep(0.35, 0.9, h);
            gl_FragColor = vec4(sky + star * vec3(0.75, 0.84, 1.0), 1.0);
          }
        `,
      }),
    );
    this.scene.add(sky);

    const terrain = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 520, 160, 96),
      new THREE.ShaderMaterial({
        uniforms: { uColorA: { value: new THREE.Color(0x12301d) }, uColorB: { value: new THREE.Color(0x405735) } },
        vertexShader: `
          varying vec2 vUv;
          varying float vHeight;
          float shorelineMask(vec2 uv) {
            float nearSideLeft = (1.0 - smoothstep(0.0, 0.16, uv.x)) * (1.0 - smoothstep(0.08, 0.18, uv.y));
            float nearSideRight = smoothstep(0.84, 1.0, uv.x) * (1.0 - smoothstep(0.08, 0.18, uv.y));
            float farBank = smoothstep(0.74, 0.86, uv.y);
            float leftBank = (1.0 - smoothstep(0.04, 0.1, uv.x)) * smoothstep(0.16, 0.44, uv.y) * (1.0 - smoothstep(0.74, 0.92, uv.y));
            float rightBank = smoothstep(0.9, 0.96, uv.x) * smoothstep(0.22, 0.5, uv.y) * (1.0 - smoothstep(0.76, 0.94, uv.y));
            float dockLanding = smoothstep(0.42, 0.48, uv.x) * (1.0 - smoothstep(0.52, 0.58, uv.x)) * smoothstep(0.64, 0.72, uv.y) * (1.0 - smoothstep(0.83, 0.91, uv.y));
            return clamp(nearSideLeft + nearSideRight + farBank + leftBank + rightBank + dockLanding, 0.0, 1.0);
          }
          void main() {
            vUv = uv;
            vec3 p = position;
            float banks = shorelineMask(uv);
            p.z += banks * (6.0 + sin(p.x * 0.025) * 2.5 + cos(p.y * 0.03) * 2.0);
            vHeight = p.z;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec2 vUv;
          varying float vHeight;
          void main() {
            float nearSideLeft = (1.0 - smoothstep(0.0, 0.16, vUv.x)) * (1.0 - smoothstep(0.08, 0.18, vUv.y));
            float nearSideRight = smoothstep(0.84, 1.0, vUv.x) * (1.0 - smoothstep(0.08, 0.18, vUv.y));
            float farBank = smoothstep(0.74, 0.86, vUv.y);
            float leftBank = (1.0 - smoothstep(0.04, 0.1, vUv.x)) * smoothstep(0.16, 0.44, vUv.y) * (1.0 - smoothstep(0.74, 0.92, vUv.y));
            float rightBank = smoothstep(0.9, 0.96, vUv.x) * smoothstep(0.22, 0.5, vUv.y) * (1.0 - smoothstep(0.76, 0.94, vUv.y));
            float dockLanding = smoothstep(0.42, 0.48, vUv.x) * (1.0 - smoothstep(0.52, 0.58, vUv.x)) * smoothstep(0.64, 0.72, vUv.y) * (1.0 - smoothstep(0.83, 0.91, vUv.y));
            float banks = clamp(nearSideLeft + nearSideRight + farBank + leftBank + rightBank + dockLanding, 0.0, 1.0);
            if (banks < 0.08) discard;
            float bands = sin(vUv.x * 70.0) * 0.025 + sin(vUv.y * 36.0) * 0.02;
            vec3 color = mix(uColorA, uColorB, smoothstep(-2.0, 12.0, vHeight) + bands);
            gl_FragColor = vec4(color, banks);
          }
        `,
      }),
    );
    terrain.rotation.x = -Math.PI / 2;
    terrain.position.set(0, -8, -100);
    this.scene.add(terrain);

    const lake = new THREE.Mesh(
      new THREE.PlaneGeometry(1050, 650, 1, 1),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        depthTest: true,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          void main() {
            vec3 deep = vec3(0.005, 0.035, 0.046);
            vec3 shallow = vec3(0.034, 0.105, 0.13);
            float shoreline = smoothstep(0.03, 0.2, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
            float fineLines = smoothstep(0.984, 1.0, fract(vUv.y * 92.0 + vUv.x * 5.0)) * 0.1;
            vec3 color = mix(deep, shallow, shoreline * 0.62) + fineLines * vec3(0.055, 0.1, 0.11);
            gl_FragColor = vec4(color, 0.96);
          }
        `,
      }),
    );
    lake.rotation.x = -Math.PI / 2;
    lake.position.set(0, -10, -78);
    this.scene.add(lake);
    this.addDock();

    const mountainMaterial = new THREE.MeshBasicMaterial({ color: 0x10282b, fog: true });
    for (let i = 0; i < 9; i += 1) {
      const mountain = new THREE.Mesh(new THREE.ConeGeometry(45 + i * 4, 85 + (i % 3) * 32, 4), mountainMaterial);
      mountain.position.set(-280 + i * 72, 25 + (i % 2) * 8, -330 - (i % 3) * 34);
      mountain.rotation.y = Math.PI * 0.25;
      mountain.scale.z = 0.55;
      this.scene.add(mountain);
    }

    const grassMaterial = new THREE.MeshBasicMaterial({ color: 0x4d8f45, transparent: true, opacity: 0.42, fog: true });
    const grassGeometry = new THREE.PlaneGeometry(0.35, 5.5);
    const grass = new THREE.InstancedMesh(grassGeometry, grassMaterial, 1600);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < 1600; i += 1) {
      const band = Math.random();
      const x = (Math.random() - 0.5) * 620;
      let z: number;
      if (band < 0.78) {
        z = -262 - Math.random() * 52;
      } else {
        z = (Math.random() < 0.5 ? -1 : 1) * (330 + Math.random() * 70);
      }
      const y = -8 + Math.random() * 3;
      matrix.makeRotationY(Math.random() * Math.PI);
      matrix.setPosition(x, y, z);
      grass.setMatrixAt(i, matrix);
    }
    this.scene.add(grass);
  }

  private addDock() {
    const dockGroup = new THREE.Group();
    dockGroup.position.set(0, -6.4, -252);

    const deckMaterial = new THREE.MeshBasicMaterial({ color: 0x594736, fog: true });
    const sideMaterial = new THREE.MeshBasicMaterial({ color: 0x2f261d, fog: true });
    const plankGeometry = new THREE.BoxGeometry(7.8, 0.7, 2.2);
    for (let i = 0; i < 28; i += 1) {
      const plank = new THREE.Mesh(plankGeometry, deckMaterial);
      plank.position.set(0, 0, i * 3.0);
      plank.rotation.y = (Math.random() - 0.5) * 0.035;
      dockGroup.add(plank);
    }

    const railGeometry = new THREE.BoxGeometry(0.45, 0.5, 84);
    const leftRail = new THREE.Mesh(railGeometry, sideMaterial);
    leftRail.position.set(-4.6, 0.35, 40.5);
    const rightRail = leftRail.clone();
    rightRail.position.x = 4.6;
    dockGroup.add(leftRail, rightRail);

    const postGeometry = new THREE.BoxGeometry(0.75, 5.5, 0.75);
    for (let i = 0; i < 12; i += 1) {
      const z = i * 7.0 + 2;
      const leftPost = new THREE.Mesh(postGeometry, sideMaterial);
      leftPost.position.set(-4.8, -2.35, z);
      const rightPost = leftPost.clone();
      rightPost.position.x = 4.8;
      dockGroup.add(leftPost, rightPost);
    }

    const mortarMaterial = new THREE.MeshBasicMaterial({ color: 0x191a1e, fog: true });
    const mortarGeometry = new THREE.CylinderGeometry(1.1, 1.25, 4.8, 16);
    for (let i = 0; i < 5; i += 1) {
      const mortar = new THREE.Mesh(mortarGeometry, mortarMaterial);
      mortar.position.set(-4 + i * 2, 2.3, 76);
      mortar.rotation.x = 0.1 * (i - 2);
      dockGroup.add(mortar);
    }

    this.dockLaunchPoint = new THREE.Vector3(0, -2.2, 76.0).add(dockGroup.position);
    this.scene.add(dockGroup);
  }

  private createScreenSpaceReflectionPass() {
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      colorSpace: THREE.SRGBColorSpace,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.sceneTarget.depthTexture = new THREE.DepthTexture(1, 1);
    this.sceneTarget.depthTexture.format = THREE.DepthFormat;
    this.sceneTarget.depthTexture.type = THREE.UnsignedIntType;

    this.ssrMaterial = new THREE.ShaderMaterial({
      depthWrite: false,
      depthTest: false,
      uniforms: {
        tColor: { value: this.sceneTarget.texture },
        tDepth: { value: this.sceneTarget.depthTexture },
        uTime: this.particleUniforms.uTime,
        uResolution: { value: new THREE.Vector2(1, 1) },
        uProjectionMatrix: { value: new THREE.Matrix4() },
        uProjectionInverse: { value: new THREE.Matrix4() },
        uViewInverse: { value: new THREE.Matrix4() },
        uViewMatrix: { value: new THREE.Matrix4() },
        uCameraWorld: { value: this.camera.position },
        uVolumeWind: { value: new THREE.Vector3(this.runtimeParams.windX, this.runtimeParams.windY, this.runtimeParams.windZ) },
        uSmokeDensityScale: { value: this.runtimeParams.smokeDensity },
        uSmokeExtinctionScale: { value: this.runtimeParams.smokeExtinction },
        uWindFlowStrength: { value: this.runtimeParams.windFlow },
        uVolumeLightScale: { value: this.runtimeParams.volumeLight },
        uWaterY: { value: -10.0 },
        uSmokeOrigins: { value: this.smokeOrigins },
        uSmokeVelocities: { value: this.smokeVelocities },
        uSmokeColors: { value: this.smokeColors },
        uSmokeParams: { value: this.smokeParams },
        uLightOrigins: { value: this.lightOrigins },
        uLightColors: { value: this.lightColors },
        uLightParams: { value: this.lightParams },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform float uTime;
        uniform vec2 uResolution;
        uniform mat4 uProjectionMatrix;
        uniform mat4 uProjectionInverse;
        uniform mat4 uViewInverse;
        uniform mat4 uViewMatrix;
        uniform vec3 uCameraWorld;
        uniform vec3 uVolumeWind;
        uniform float uSmokeDensityScale;
        uniform float uSmokeExtinctionScale;
        uniform float uWindFlowStrength;
        uniform float uVolumeLightScale;
        uniform float uWaterY;
        uniform vec4 uSmokeOrigins[${maxVolumeEvents}];
        uniform vec4 uSmokeVelocities[${maxVolumeEvents}];
        uniform vec4 uSmokeColors[${maxVolumeEvents}];
        uniform vec4 uSmokeParams[${maxVolumeEvents}];
        uniform vec4 uLightOrigins[${maxVolumetricLights}];
        uniform vec4 uLightColors[${maxVolumetricLights}];
        uniform vec4 uLightParams[${maxVolumetricLights}];
        varying vec2 vUv;

        vec3 reconstructViewPosition(vec2 uv, float depth) {
          vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec4 view = uProjectionInverse * clip;
          return view.xyz / max(view.w, 0.00001);
        }

        vec3 reconstructWorldPosition(vec2 uv, float depth) {
          vec4 view = vec4(reconstructViewPosition(uv, depth), 1.0);
          vec4 world = uViewInverse * view;
          return world.xyz / max(world.w, 0.00001);
        }

        vec2 projectViewPosition(vec3 viewPosition) {
          vec4 clip = uProjectionMatrix * vec4(viewPosition, 1.0);
          vec3 ndc = clip.xyz / max(clip.w, 0.00001);
          return ndc.xy * 0.5 + 0.5;
        }

        vec3 waterNormal(vec3 worldPosition) {
          float rippleX = sin(worldPosition.x * 0.026 + worldPosition.z * 0.012) * 0.018;
          float rippleZ = cos(worldPosition.z * 0.025 - worldPosition.x * 0.01) * 0.016;
          return normalize(vec3(-rippleX, 1.0, -rippleZ));
        }

        float hash13(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        vec3 smokeCurl(vec3 p, float seed, float age) {
          return vec3(
            sin(p.z * 0.027 + p.y * 0.011 + age * 0.55 + seed),
            cos(p.x * 0.021 + p.z * 0.018 + age * 0.38 + seed * 1.7),
            sin(p.y * 0.02 - p.x * 0.014 + age * 0.45 + seed * 2.3)
          );
        }

        vec3 windFlow3d(vec3 p, float seed, float age) {
          vec3 q = p * 0.045 + vec3(age * 0.12, -age * 0.05, age * 0.09);
          vec3 large = vec3(
            sin(q.z * 1.7 + q.y * 0.8 + seed),
            cos(q.x * 1.2 - q.z * 0.9 + seed * 1.9),
            sin(q.y * 1.4 + q.x * 0.7 - seed * 1.3)
          );
          vec3 small = vec3(
            cos(q.y * 3.1 - q.z * 2.0 + age * 0.37 + seed * 0.4),
            sin(q.z * 2.7 + q.x * 2.3 + age * 0.22),
            cos(q.x * 2.6 - q.y * 2.2 - age * 0.31 + seed)
          );
          return normalize(uVolumeWind + large * 1.45 * uWindFlowStrength + small * 0.65 * uWindFlowStrength);
        }

        float smokeDensityAt(vec3 worldPosition, out vec3 smokeAlbedo, out vec3 injectedLight) {
          float density = 0.0;
          smokeAlbedo = vec3(0.0);
          injectedLight = vec3(0.0);

          float groundMist = smoothstep(42.0, -8.0, worldPosition.y) * smoothstep(-290.0, -40.0, worldPosition.z) * (1.0 - smoothstep(145.0, 230.0, length(worldPosition.xz - vec2(0.0, -90.0))));
          float mistNoise = hash13(floor(worldPosition * 0.055 + vec3(uTime * 0.12, 0.0, -uTime * 0.18)));
          density += groundMist * (0.008 + mistNoise * 0.006);
          smokeAlbedo += vec3(0.28, 0.33, 0.36) * groundMist * 0.024;

          for (int i = 0; i < ${maxVolumeEvents}; i++) {
            vec4 originBirth = uSmokeOrigins[i];
            vec4 velocityLife = uSmokeVelocities[i];
            vec4 colorRadius = uSmokeColors[i];
            vec4 params = uSmokeParams[i];
            float age = uTime - originBirth.w;
            float alive = step(0.0, age) * step(age, velocityLife.w);
            vec3 center = originBirth.xyz + velocityLife.xyz * age;
            vec3 flow = windFlow3d(center, params.z, age);
            center += flow * age * (3.1 + age * 0.08) * uWindFlowStrength;
            center += smokeCurl(center * 0.08, params.z, age) * age * 1.35 * uWindFlowStrength;
            float radius = colorRadius.w + age * params.y;
            vec3 samplePosition = worldPosition - flow * min(age, 9.0) * 2.2 * uWindFlowStrength;
            vec3 delta = samplePosition - center;
            float normalizedDistance = dot(delta, delta) / max(radius * radius, 0.001);
            float core = exp(-normalizedDistance * 1.72);
            float brokenShape = 0.72 + 0.28 * hash13(floor((samplePosition + params.z * 17.0 + age * vec3(2.0, -0.4, -1.2)) * 0.13));
            float fade = alive * smoothstep(velocityLife.w, velocityLife.w * 0.55, age);
            float eventDensity = core * params.x * brokenShape * fade * uSmokeDensityScale;
            density += eventDensity;
            smokeAlbedo += colorRadius.rgb * eventDensity;
          }

          for (int i = 0; i < ${maxVolumetricLights}; i++) {
            vec4 originBirth = uLightOrigins[i];
            vec4 colorIntensity = uLightColors[i];
            vec4 params = uLightParams[i];
            float age = uTime - originBirth.w;
            float alive = step(0.0, age) * step(age, params.y);
            float distToLight = length(worldPosition - originBirth.xyz);
            float nearFalloff = exp(-(distToLight * distToLight) / max(params.x * params.x, 0.001));
            float farScatter = exp(-distToLight / max(params.x * 1.55, 0.001)) * 0.34;
            float falloff = max(nearFalloff, farScatter);
            float lightEnvelope = smoothstep(0.0, 0.08, age) * exp(-age * 1.55) * smoothstep(params.y, params.y * 0.45, age);
            injectedLight += colorIntensity.rgb * colorIntensity.w * falloff * lightEnvelope * alive * uVolumeLightScale;
          }
          injectedLight = injectedLight / (vec3(1.0) + injectedLight * 0.42);

          if (density > 0.0001) {
            smokeAlbedo /= max(density, 0.0001);
          } else {
            smokeAlbedo = vec3(0.26, 0.3, 0.33);
          }
          return clamp(density, 0.0, 2.0);
        }

        vec4 raymarchFroxelVolume(vec3 rayStart, vec3 rayEnd, vec2 uv) {
          vec3 segment = rayEnd - rayStart;
          float segmentLength = length(segment);
          if (segmentLength < 0.1) {
            return vec4(0.0, 0.0, 0.0, 1.0);
          }
          vec3 rayDirection = segment / segmentLength;
          vec3 accumulated = vec3(0.0);
          float transmittance = 1.0;
          float jitter = hash13(vec3(uv * uResolution, floor(uTime * 30.0))) - 0.5;

          for (int i = 0; i < ${volumeRaymarchSteps}; i++) {
            float stepIndex = float(i) + 0.5 + jitter * 0.55;
            float t = clamp(stepIndex / ${volumeRaymarchSteps.toFixed(1)}, 0.0, 1.0);
            float depthBias = t * t * (3.0 - 2.0 * t);
            float distanceAlongRay = mix(2.0, segmentLength, depthBias);
            vec3 p = rayStart + rayDirection * distanceAlongRay;

            vec3 smokeAlbedo;
            vec3 injectedLight;
            float density = smokeDensityAt(p, smokeAlbedo, injectedLight);
            float stepSize = segmentLength / ${volumeRaymarchSteps.toFixed(1)};
            float extinction = density * stepSize * 0.023 * uSmokeExtinctionScale;
            float localTransmission = exp(-extinction);
            vec3 skyScatter = (vec3(0.048, 0.056, 0.062) + smokeAlbedo * 0.36) * density;
            vec3 inScatter = (skyScatter + injectedLight * smokeAlbedo * density * 0.52) * (1.0 - localTransmission);
            accumulated += transmittance * inScatter;
            transmittance *= localTransmission;
            if (transmittance < 0.025) {
              break;
            }
          }

          return vec4(accumulated, transmittance);
        }

        vec3 surfaceFireworkAmbient(vec3 worldPosition, vec3 baseColor) {
          vec3 ambient = vec3(0.0);
          for (int i = 0; i < ${maxVolumetricLights}; i++) {
            vec4 originBirth = uLightOrigins[i];
            vec4 colorIntensity = uLightColors[i];
            vec4 params = uLightParams[i];
            float age = uTime - originBirth.w;
            float alive = step(0.0, age) * step(age, params.y);
            float distToLight = length(worldPosition - originBirth.xyz);
            float nearFalloff = exp(-(distToLight * distToLight) / max(params.x * params.x * 1.4, 0.001));
            float farScatter = exp(-distToLight / max(params.x * 1.9, 0.001)) * 0.22;
            float falloff = max(nearFalloff, farScatter);
            float lightEnvelope = smoothstep(0.0, 0.08, age) * exp(-age * 1.55) * smoothstep(params.y, params.y * 0.45, age);
            ambient += colorIntensity.rgb * colorIntensity.w * falloff * lightEnvelope * alive;
          }
          ambient = ambient / (vec3(1.0) + ambient * 0.7);
          float receive = smoothstep(75.0, -8.0, worldPosition.y);
          return baseColor + ambient * receive * 0.085;
        }

        vec3 sampleRaymarchedReflection(vec3 viewPosition, vec3 viewDirection, vec3 normalView, out float hitStrength) {
          vec3 reflected = normalize(reflect(viewDirection, normalView));
          vec3 hitColor = vec3(0.0);
          hitStrength = 0.0;

          float stride = 5.0;
          for (int i = 0; i < 34; i++) {
            float stepIndex = float(i) + 1.0;
            vec3 rayPosition = viewPosition + reflected * (stride * stepIndex + stepIndex * stepIndex * 0.34);
            vec4 clip = uProjectionMatrix * vec4(rayPosition, 1.0);
            vec3 ndc = clip.xyz / max(clip.w, 0.00001);
            vec2 uv = ndc.xy * 0.5 + 0.5;
            if (uv.x < 0.002 || uv.x > 0.998 || uv.y < 0.002 || uv.y > 0.998) {
              continue;
            }

            float sceneDepth = texture2D(tDepth, uv).x;
            if (sceneDepth >= 0.9999) {
              continue;
            }
            vec3 sceneView = reconstructViewPosition(uv, sceneDepth);
            float thickness = 3.5 + stepIndex * 0.38;
            bool behindSurface = rayPosition.z < sceneView.z + thickness;
            bool notTooFarBehind = rayPosition.z > sceneView.z - 48.0;
            if (behindSurface && notTooFarBehind) {
              hitColor = texture2D(tColor, uv).rgb;
              hitStrength = 1.0 - stepIndex / 34.0;
              break;
            }
          }

          return hitColor;
        }

        void main() {
          vec3 baseColor = texture2D(tColor, vUv).rgb;
          float depth = texture2D(tDepth, vUv).x;
          bool skyPixel = depth >= 0.9999;
          vec3 rayStart = uCameraWorld;
          vec3 rayEnd = skyPixel ? reconstructWorldPosition(vUv, 0.999) : reconstructWorldPosition(vUv, depth);
          if (skyPixel) {
            rayEnd = rayStart + normalize(rayEnd - rayStart) * 460.0;
          }
          vec4 volume = raymarchFroxelVolume(rayStart, rayEnd, vUv);
          baseColor = baseColor * volume.a + volume.rgb;

          if (depth >= 0.9999) {
            gl_FragColor = vec4(baseColor, 1.0);
            return;
          }

          vec3 worldPosition = reconstructWorldPosition(vUv, depth);
          baseColor = surfaceFireworkAmbient(worldPosition, baseColor);
          vec3 viewPosition = reconstructViewPosition(vUv, depth);
          float waterMask = 1.0 - smoothstep(0.55, 1.8, abs(worldPosition.y - uWaterY));
          waterMask *= smoothstep(0.02, 0.16, vUv.y);
          waterMask *= 1.0 - smoothstep(0.82, 0.98, vUv.y);

          if (waterMask <= 0.001) {
            gl_FragColor = vec4(baseColor, 1.0);
            return;
          }

          vec3 normalWorld = waterNormal(worldPosition);
          vec3 normalView = normalize((uViewMatrix * vec4(normalWorld, 0.0)).xyz);
          vec3 viewDirection = normalize(viewPosition);
          float fresnel = pow(1.0 - clamp(dot(-viewDirection, normalView), 0.0, 1.0), 2.2);

          float hitStrength = 0.0;
          vec3 ssr = sampleRaymarchedReflection(viewPosition, viewDirection, normalView, hitStrength);

          vec2 ripple = vec2(
            sin(worldPosition.x * 0.036 + worldPosition.z * 0.017),
            cos(worldPosition.z * 0.033 - worldPosition.x * 0.011)
          ) / uResolution * 5.0;
          vec2 reflectedUv = vec2(vUv.x, 1.0 - vUv.y) + ripple;
          vec3 emissiveFallback = texture2D(tColor, clamp(reflectedUv, vec2(0.001), vec2(0.999))).rgb;
          float fallbackStrength = smoothstep(0.12, 0.75, max(max(emissiveFallback.r, emissiveFallback.g), emissiveFallback.b));

          vec3 reflection = mix(emissiveFallback, ssr, hitStrength);
          float reflectionAmount = waterMask * (0.22 + fresnel * 0.48) * max(hitStrength, fallbackStrength * 0.75);
          reflection *= vec3(0.52, 0.76, 0.88);
          vec3 waterTint = vec3(0.0, 0.035, 0.055) * waterMask;
          vec3 finalColor = baseColor + reflection * reflectionAmount + waterTint;

          gl_FragColor = vec4(finalColor, 1.0);
        }
      `,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.ssrMaterial);
    this.postScene.add(quad);
  }

  private createParticleSystem(capacity: number) {
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("aOrigin", new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aDirection", new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aBirthLife", new THREE.BufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aParams", new THREE.BufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setDrawRange(0, capacity);
    this.cursor = 0;
    this.particleDeaths = new Float32Array(capacity);
    this.spitterEvents = [];
    this.pendingVolumetricBursts = [];
    this.pendingLaunchSmoke = [];

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: this.particleUniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uPixelRatio;
        uniform vec3 uWind;
        attribute vec3 aOrigin;
        attribute vec3 aDirection;
        attribute vec3 aColor;
        attribute vec2 aBirthLife;
        attribute vec4 aParams;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vCore;

        void main() {
          float age = uTime - aBirthLife.x;
          float life = aBirthLife.y;
          float alive = step(0.0, age) * step(age, life);
          float t = clamp(age / max(life, 0.001), 0.0, 1.0);
          float speed = aParams.x;
          float size = aParams.y;
          float smoke = aParams.z;
          float behavior = floor(aParams.w);
          float randomizer = fract(aParams.w);
          float isTrail = 1.0 - step(0.5, abs(behavior - 1.0));
          float isSparkler = 1.0 - step(0.5, abs(behavior - 2.0));
          float isSplitter = 1.0 - step(0.5, abs(behavior - 3.0));
          float isSpitterChild = 1.0 - step(0.5, abs(behavior - 4.0));
          float sparkle = randomizer;
          float drag = 1.18 + sparkle * 0.95 + smoke * 0.85;
          drag = mix(drag, 2.8 + sparkle * 1.4, isTrail);
          drag = mix(drag, 0.58 + sparkle * 0.22, isSpitterChild);
          float travel = speed * (1.0 - exp(-drag * age)) / drag;
          float driftAge = (1.0 - exp(-1.35 * age)) / 1.35;
          vec3 wind = uWind * driftAge * (0.16 + smoke * 0.34) * mix(1.0, 0.22, isSpitterChild);
          vec3 curl = vec3(
            sin(aOrigin.z * 0.04 + age * 3.0 + aParams.w * 8.0),
            cos(aOrigin.x * 0.03 + age * 2.1),
            sin(aOrigin.y * 0.025 - age * 2.4)
          ) * driftAge * (3.5 + smoke * 6.0) * mix(1.0, 0.18, isSpitterChild);
          float gravityStrength = mix(0.12 + smoke * 0.1, 0.68, isSpitterChild);
          vec3 gravity = vec3(0.0, -28.0, 0.0) * age * age * gravityStrength;
          vec3 smokeLift = vec3(0.0, smoke * driftAge * 22.0, 0.0) * (1.0 - isSpitterChild);
          vec3 pos = aOrigin + aDirection * travel + wind + curl + gravity + smokeLift;
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * mv;
          float distanceScale = 260.0 / max(30.0, -mv.z);
          float strobe = 0.62 + 0.38 * sin(age * (18.0 + randomizer * 22.0) + randomizer * 6.28318);
          float sparklerPulse = mix(1.0, smoothstep(0.22, 1.0, strobe), clamp(isSparkler + isSplitter + isSpitterChild, 0.0, 1.0));
          gl_PointSize = alive * size * uPixelRatio * distanceScale * (1.0 + sparkle * sin(age * 34.0) * 0.22) * mix(1.0, 0.58, isTrail) * mix(1.0, 0.72, isSpitterChild);
          vColor = aColor * (0.62 + sparkle * 0.46) * sparklerPulse;
          vAlpha = alive * smoothstep(1.0, 0.0, t) * smoothstep(0.0, 0.04, t) * mix(1.0, 0.55, isTrail);
          vCore = 1.0 - t;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        varying float vCore;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0) discard;
          float core = exp(-d * 5.5);
          float halo = exp(-d * 1.2) * 0.42;
          float alpha = vAlpha * smoothstep(1.0, 0.0, d);
          gl_FragColor = vec4(vColor * (core * 1.15 + halo * 0.62) * alpha, alpha);
        }
      `,
    });

    this.particles = new THREE.Points(this.geometry, material);
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);

    const smokeMaterial = material.clone();
    smokeMaterial.blending = THREE.NormalBlending;
    smokeMaterial.depthWrite = false;
    smokeMaterial.transparent = true;
    this.smoke = new THREE.Points(this.geometry, smokeMaterial);
  }

  private seedShow() {
    this.cursor = 0;
    const start = this.clock.getElapsedTime();
    for (let i = 0; i < 18; i += 1) {
      const angle = i * 2.399963;
      const mortarOffset = new THREE.Vector3(-4 + (i % 5) * 2, 0, -(i % 3) * 1.8);
      this.spawnInvisibleProjectileFirework({
        launch: this.dockLaunchPoint.clone().add(mortarOffset),
        velocity: new THREE.Vector3(Math.cos(angle + 0.6) * 22, 132 + (i % 5) * 12, -132 + Math.sin(angle) * 22),
        birth: start + i * 1.08,
        fuse: 1.02 + (i % 4) * 0.12,
        trail: i % 3 !== 1,
        count: 2600 + (i % 4) * 500,
        behavior: i % 5 === 0 ? 3 : i % 4 === 0 ? 2 : 0,
        colorA: palette[i % palette.length],
        colorB: palette[(i + 3) % palette.length],
        secondaryBursts: i % 5 === 0 ? 2 : 0,
      });
    }
  }

  private spawnInvisibleProjectileFirework(options: {
    launch: THREE.Vector3;
    velocity: THREE.Vector3;
    birth: number;
    fuse: number;
    trail: boolean;
    count: number;
    behavior: 0 | 2 | 3;
    colorA: THREE.Color;
    colorB: THREE.Color;
    secondaryBursts: number;
  }) {
    const gravity = new THREE.Vector3(0, -22, 0);
    const burstPosition = options.launch
      .clone()
      .addScaledVector(options.velocity, options.fuse)
      .addScaledVector(gravity, 0.5 * options.fuse * options.fuse);

    if (options.trail) {
      this.spawnLaunchTrail(options.launch, options.velocity, gravity, options.birth, options.fuse, options.colorA);
    }

    const spitterMode = options.behavior === 2 || options.behavior === 3;
    this.spawnShellBurst(
      burstPosition,
      options.birth + options.fuse,
      spitterMode ? Math.floor(options.count * 0.36) : options.count,
      spitterMode ? 42 : 58 + options.fuse * 18,
      spitterMode ? 78 : 96 + options.fuse * 28,
      options.colorA,
      options.colorB,
      0,
    );

    for (let i = 0; i < options.secondaryBursts; i += 1) {
      const offset = new THREE.Vector3(
        Math.sin((i + 1) * 2.17) * 18,
        Math.cos((i + 2) * 1.83) * 10,
        Math.cos((i + 1) * 2.43) * 16,
      );
      this.spawnShellBurst(
        burstPosition.clone().add(offset),
        options.birth + options.fuse + 0.48 + i * 0.22,
        Math.floor(options.count * (spitterMode ? 0.1 : 0.22)),
        26,
        58,
        options.colorB,
        options.colorA,
        0,
      );
    }

    if (spitterMode) {
      const spitterCount = options.behavior === 3 ? 14 : 9;
      for (let i = 0; i < spitterCount; i += 1) {
        const theta = Math.random() * Math.PI * 2;
        const vertical = -0.28 + Math.random() * 1.15;
        const horizontal = 0.7 + Math.random() * 0.55;
        const direction = new THREE.Vector3(Math.cos(theta) * horizontal, vertical, Math.sin(theta) * horizontal).normalize();
        const start = options.birth + options.fuse + 0.05 + Math.random() * 0.2;
        const duration = 0.58 + Math.random() * (options.behavior === 3 ? 0.5 : 0.36);
        this.scheduleSpitterEvent({
          start,
          end: start + duration,
          nextEmit: start,
          origin: burstPosition.clone().addScaledVector(direction, 4 + Math.random() * 8),
          velocity: direction.multiplyScalar(38 + Math.random() * 46).add(new THREE.Vector3(options.velocity.x * 0.018, 0, options.velocity.z * 0.014)),
          colorA: options.colorA.clone(),
          colorB: options.colorB.clone(),
          rate: options.behavior === 3 ? 0.045 : 0.06,
          batchSize: options.behavior === 3 ? 72 : 54,
        });
      }
    }
  }

  private scheduleSpitterEvent(event: SpitterEvent) {
    this.spitterEvents.push(event);
  }

  private updateSpitterEvents(time: number) {
    if (this.spitterEvents.length === 0) return;
    const gravity = new THREE.Vector3(0, -34, 0);
    const activeEvents: SpitterEvent[] = [];
    for (const event of this.spitterEvents) {
      if (time > event.end) continue;
      while (time >= event.nextEmit && event.nextEmit <= event.end) {
        const age = event.nextEmit - event.start;
        const origin = event.origin.clone().addScaledVector(event.velocity, age).addScaledVector(gravity, 0.5 * age * age);
        const velocity = event.velocity.clone().addScaledVector(gravity, age);
        this.emitSpitterBatch(origin, velocity, event.nextEmit, event.batchSize, event.colorA, event.colorB);
        event.nextEmit += event.rate;
      }
      activeEvents.push(event);
    }
    this.spitterEvents = activeEvents;
  }

  private emitSpitterBatch(origin: THREE.Vector3, emitterVelocity: THREE.Vector3, birth: number, count: number, colorA: THREE.Color, colorB: THREE.Color) {
    const emitterDirection = emitterVelocity.clone().normalize();
    for (let i = 0; i < count; i += 1) {
      const theta = Math.random() * Math.PI * 2;
      const scatter = new THREE.Vector3(Math.cos(theta) * (0.4 + Math.random() * 0.7), -0.28 + Math.random() * 0.44, Math.sin(theta) * (0.4 + Math.random() * 0.7));
      const direction = emitterDirection.clone().multiplyScalar(0.74 + Math.random() * 0.24).add(scatter.multiplyScalar(0.36 + Math.random() * 0.32)).normalize();
      const color = colorA.clone().lerp(colorB, Math.random());
      this.writeParticle(
        origin,
        direction,
        color,
        birth + Math.random() * 0.025,
        0.52 + Math.random() * 0.72,
        56 + emitterVelocity.length() * 0.36 + Math.random() * 62,
        2.3 + Math.random() * 4.4,
        0.0,
        4,
      );
    }
    this.markAttributesDirty();
  }

  private registerVolumetricBurst(origin: THREE.Vector3, birth: number, colorA: THREE.Color, colorB: THREE.Color, scale = 1) {
    const smokeIndex = this.allocateSmokeEventSlot(birth);
    const smokeColor = new THREE.Color(0x889098).lerp(colorA, 0.1).lerp(colorB, 0.06);
    if (smokeIndex !== undefined) {
      this.smokeOrigins[smokeIndex].set(origin.x, origin.y, origin.z, birth);
      this.smokeVelocities[smokeIndex].set(
        0.8 + (Math.random() - 0.5) * 2.8,
        0.35 + Math.random() * 1.2,
        -2.1 - Math.random() * 2.0,
        24 + Math.random() * 14,
      );
      this.smokeColors[smokeIndex].set(smokeColor.r, smokeColor.g, smokeColor.b, 34 * scale + Math.random() * 20);
      this.smokeParams[smokeIndex].set(0.88 * scale, 7.2 + Math.random() * 4.8, Math.random() * 100, 0);
    }

    const lightIndex = this.allocateVolumetricLightSlot(birth);
    if (lightIndex !== undefined) {
      const lightColor = colorA.clone().lerp(colorB, 0.45);
      this.lightOrigins[lightIndex].set(origin.x, origin.y, origin.z, birth);
      this.lightColors[lightIndex].set(lightColor.r, lightColor.g, lightColor.b, 6.2 * scale);
      this.lightParams[lightIndex].set(230 * scale, 2.1 + Math.random() * 0.55, Math.random() * 100, 0);
    }
  }

  private queueVolumetricBurst(origin: THREE.Vector3, birth: number, colorA: THREE.Color, colorB: THREE.Color, scale = 1) {
    this.pendingVolumetricBursts.push({
      origin: origin.clone(),
      birth,
      colorA: colorA.clone(),
      colorB: colorB.clone(),
      scale,
    });
  }

  private registerLaunchSmoke(origin: THREE.Vector3, birth: number, color: THREE.Color) {
    const smokeIndex = this.allocateSmokeEventSlot(birth);
    if (smokeIndex === undefined) return;
    const smokeColor = new THREE.Color(0x92989b).lerp(color, 0.05);
    this.smokeOrigins[smokeIndex].set(origin.x, origin.y, origin.z, birth);
    this.smokeVelocities[smokeIndex].set(0.45 + (Math.random() - 0.5) * 1.2, 0.2 + Math.random() * 0.8, -1.2 - Math.random() * 1.3, 16 + Math.random() * 8);
    this.smokeColors[smokeIndex].set(smokeColor.r, smokeColor.g, smokeColor.b, 15 + Math.random() * 9);
    this.smokeParams[smokeIndex].set(0.34, 4.7 + Math.random() * 2.9, Math.random() * 100, 0);
  }

  private queueLaunchSmoke(origin: THREE.Vector3, birth: number, color: THREE.Color) {
    this.pendingLaunchSmoke.push({
      origin: origin.clone(),
      birth,
      color: color.clone(),
    });
  }

  private allocateSmokeEventSlot(time: number): number | undefined {
    for (let offset = 0; offset < maxVolumeEvents; offset += 1) {
      const index = (this.volumeEventCursor + offset) % maxVolumeEvents;
      if (this.smokeOrigins[index].w + this.smokeVelocities[index].w <= time) {
        this.volumeEventCursor = (index + 1) % maxVolumeEvents;
        return index;
      }
    }
    let bestIndex: number | undefined;
    let bestAgeRatio = 0;
    for (let offset = 0; offset < maxVolumeEvents; offset += 1) {
      const index = (this.volumeEventCursor + offset) % maxVolumeEvents;
      const birth = this.smokeOrigins[index].w;
      const life = this.smokeVelocities[index].w;
      const ageRatio = (time - birth) / Math.max(life, 0.001);
      if (ageRatio > 0.64 && ageRatio > bestAgeRatio) {
        bestAgeRatio = ageRatio;
        bestIndex = index;
      }
    }
    if (bestIndex !== undefined) {
      this.volumeEventCursor = (bestIndex + 1) % maxVolumeEvents;
      return bestIndex;
    }
    return undefined;
  }

  private allocateVolumetricLightSlot(time: number): number | undefined {
    for (let offset = 0; offset < maxVolumetricLights; offset += 1) {
      const index = (this.volumetricLightCursor + offset) % maxVolumetricLights;
      if (this.lightOrigins[index].w + this.lightParams[index].y <= time) {
        this.volumetricLightCursor = (index + 1) % maxVolumetricLights;
        return index;
      }
    }
    return undefined;
  }

  private updatePendingVolumetrics(time: number) {
    if (this.pendingLaunchSmoke.length > 0) {
      const remainingSmoke: PendingLaunchSmoke[] = [];
      for (const event of this.pendingLaunchSmoke) {
        if (event.birth <= time) {
          this.registerLaunchSmoke(event.origin, event.birth, event.color);
        } else {
          remainingSmoke.push(event);
        }
      }
      this.pendingLaunchSmoke = remainingSmoke;
    }

    if (this.pendingVolumetricBursts.length > 0) {
      const remainingBursts: PendingVolumetricBurst[] = [];
      for (const event of this.pendingVolumetricBursts) {
        if (event.birth <= time) {
          this.registerVolumetricBurst(event.origin, event.birth, event.colorA, event.colorB, event.scale);
        } else {
          remainingBursts.push(event);
        }
      }
      this.pendingVolumetricBursts = remainingBursts;
    }
  }

  private spawnLaunchTrail(
    launch: THREE.Vector3,
    velocity: THREE.Vector3,
    gravity: THREE.Vector3,
    birth: number,
    fuse: number,
    color: THREE.Color,
  ) {
    const count = 1800;
    for (let i = 0; i < count; i += 1) {
      const t = (i / count) * fuse;
      const origin = launch.clone().addScaledVector(velocity, t).addScaledVector(gravity, 0.5 * t * t);
      if (i % 480 === 0) {
        this.queueLaunchSmoke(origin, birth + t, color);
      }
      const drift = new THREE.Vector3((Math.random() - 0.5) * 0.8, -0.3 - Math.random() * 0.6, (Math.random() - 0.5) * 0.8).normalize();
      this.writeParticle(
        origin,
        drift,
        color.clone().lerp(new THREE.Color(1.0, 0.75, 0.35), 0.35 + Math.random() * 0.4),
        birth + t,
        0.62 + Math.random() * 0.58,
        12 + Math.random() * 18,
        5 + Math.random() * 5,
        0.22,
        1,
      );
    }
    this.markAttributesDirty();
  }

  private spawnShellBurst(
    origin: THREE.Vector3,
    birth: number,
    count: number,
    radiusSpeed: number,
    sparkSpeed: number,
    colorA: THREE.Color,
    colorB: THREE.Color,
    behavior: 0 | 2 | 3 = 0,
  ) {
    for (let i = 0; i < count; i += 1) {
      const u = Math.random();
      const v = Math.random();
      const theta = Math.PI * 2 * u;
      const z = 2 * v - 1;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const direction = new THREE.Vector3(Math.cos(theta) * r, z, Math.sin(theta) * r).normalize();
      const color = colorA.clone().lerp(colorB, Math.random() * Math.random());
      const speed = sparkSpeed * (0.72 + Math.random() * 0.72) + radiusSpeed * Math.random() * 0.28;
      const size = 4.5 + Math.random() * 8.5;
      const smoke = Math.random() < 0.16 ? 0.8 : 0.08;
      this.writeParticle(origin, direction, color, birth + Math.random() * 0.12, 2.4 + Math.random() * 2.4, speed, size, smoke, behavior);
    }
    this.queueVolumetricBurst(origin, birth, colorA, colorB, Math.min(1.75, Math.max(0.65, count / 8000)));
    this.markAttributesDirty();
  }

  private writeParticle(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    color: THREE.Color,
    birth: number,
    life: number,
    speed: number,
    size: number,
    smoke: number,
    behavior: number,
  ) {
    const index = this.allocateParticleSlot(this.clock.getElapsedTime());
    if (index === undefined) return;
    const originAttr = this.geometry.getAttribute("aOrigin") as THREE.BufferAttribute;
    const directionAttr = this.geometry.getAttribute("aDirection") as THREE.BufferAttribute;
    const colorAttr = this.geometry.getAttribute("aColor") as THREE.BufferAttribute;
    const birthLifeAttr = this.geometry.getAttribute("aBirthLife") as THREE.BufferAttribute;
    const paramsAttr = this.geometry.getAttribute("aParams") as THREE.BufferAttribute;
    originAttr.setXYZ(index, origin.x, origin.y, origin.z);
    directionAttr.setXYZ(index, direction.x, direction.y, direction.z);
    colorAttr.setXYZ(index, color.r, color.g, color.b);
    birthLifeAttr.setXY(index, birth, life);
    paramsAttr.setXYZW(index, speed, size, smoke, behavior + Math.random() * 0.99);
    this.particleDeaths[index] = birth + life;
  }

  private allocateParticleSlot(time: number): number | undefined {
    const maxAttempts = Math.min(this.capacity, 1024);
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const index = (this.cursor + attempt) % this.capacity;
      if (this.particleDeaths[index] <= time) {
        this.cursor = (index + 1) % this.capacity;
        return index;
      }
    }
    return undefined;
  }

  private markAttributesDirty() {
    for (const attribute of Object.values(this.geometry.attributes)) {
      attribute.needsUpdate = true;
    }
  }

  private animate = () => {
    this.animationId = requestAnimationFrame(this.animate);
    const time = this.clock.getElapsedTime();
    this.particleUniforms.uTime.value = time;
    this.updateSpitterEvents(time);
    this.updatePendingVolumetrics(time);
    this.updateAutoLaunch(time);
    this.camera.position.x = Math.sin(time * 0.055) * 36;
    this.camera.position.y = 54 + Math.sin(time * 0.12) * 6;
    this.camera.position.z = 172 + Math.cos(time * 0.06) * 22;
    this.rayOrigin.set(0, 42, -140);
    this.camera.lookAt(this.rayOrigin);
    this.ssrMaterial.uniforms.uProjectionMatrix.value.copy(this.camera.projectionMatrix);
    this.ssrMaterial.uniforms.uProjectionInverse.value.copy(this.camera.projectionMatrixInverse);
    this.ssrMaterial.uniforms.uViewInverse.value.copy(this.camera.matrixWorld);
    this.ssrMaterial.uniforms.uViewMatrix.value.copy(this.camera.matrixWorldInverse);
    this.ssrMaterial.uniforms.uCameraWorld.value.copy(this.camera.position);
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);
  };

  private resize = () => {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.sceneTarget.setSize(Math.floor(width * this.renderer.getPixelRatio()), Math.floor(height * this.renderer.getPixelRatio()));
    this.ssrMaterial.uniforms.uResolution.value.set(width * this.renderer.getPixelRatio(), height * this.renderer.getPixelRatio());
  };
}
