import "./style.css";
import { ThreeFireworksScene } from "./ThreeFireworksScene";
import { compositeShader, computeShader, renderShader } from "./shaders";

type Quality = "low" | "medium" | "high";

type RuntimeStats = {
  mode: "webgpu" | "fallback";
  hdr: string;
  particles: number;
  instructions: number;
};

const qualityParticleCaps: Record<Quality, number> = {
  low: 65_536,
  medium: 262_144,
  high: 1_048_576,
};

const maxInstructions = 64;
const maxSpawnPerInstruction = 8192;
const instructionFloatCount = 36;
const instructionStride = instructionFloatCount * 4;

class FireworksGpuApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly status: RuntimeStats = {
    mode: "fallback",
    hdr: "SDR fallback",
    particles: 0,
    instructions: 0,
  };

  private device?: GPUDevice;
  private context?: GPUCanvasContext;
  private presentationFormat: GPUTextureFormat = "bgra8unorm";
  private readonly hdrFormat: GPUTextureFormat = "rgba16float";
  private hdrTexture?: GPUTexture;
  private hdrView?: GPUTextureView;
  private depthTexture?: GPUTexture;
  private depthView?: GPUTextureView;
  private sampler?: GPUSampler;
  private frameBuffer?: GPUBuffer;
  private compositeFrameBuffer?: GPUBuffer;
  private instructionBuffer?: GPUBuffer;
  private particleBuffer?: GPUBuffer;
  private counterBuffer?: GPUBuffer;
  private computeBindGroup?: GPUBindGroup;
  private renderBindGroup?: GPUBindGroup;
  private compositeBindGroup?: GPUBindGroup;
  private resetPipeline?: GPUComputePipeline;
  private spawnPipeline?: GPUComputePipeline;
  private updatePipeline?: GPUComputePipeline;
  private renderPipeline?: GPURenderPipeline;
  private compositePipeline?: GPURenderPipeline;
  private particleCapacity = qualityParticleCaps.high;
  private quality: Quality = "high";
  private startTime = performance.now();
  private previousTime = 0;
  private resetToken = 1;
  private lastFrame = performance.now();
  private animationId = 0;
  private resizeObserver?: ResizeObserver;
  private hdrDisplayAvailable = false;
  private p3Available = false;
  private useHdrCanvas = false;
  private manualBurstSequence = 0;
  private lastManualBurstTime = -1000;
  private queuedManualBurst = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  getStats(): RuntimeStats {
    return { ...this.status };
  }

  async init() {
    if (!navigator.gpu) {
      this.installFallback("WebGPU unavailable");
      return;
    }

    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) {
      this.installFallback("No WebGPU adapter");
      return;
    }

    this.device = await adapter.requestDevice();
    this.device.lost.then(() => this.installFallback("WebGPU device lost")).catch(() => {});
    this.context = (this.canvas.getContext("webgpu") as GPUCanvasContext | null) ?? undefined;
    if (!this.context) {
      this.installFallback("No WebGPU context");
      return;
    }

    this.hdrDisplayAvailable = window.matchMedia?.("(dynamic-range: high)").matches === true;
    this.p3Available = window.matchMedia?.("(color-gamut: p3)").matches === true;
    this.configureCanvas();
    this.createResources();
    this.createPipelines();
    this.uploadShowInstructions();
    if (this.queuedManualBurst) {
      this.queuedManualBurst = false;
      this.triggerBurst();
    }
    this.attachResize();
    this.status.mode = "webgpu";
    this.frame();
  }

  setQuality(quality: Quality) {
    if (this.quality === quality || !this.device) return;
    this.quality = quality;
    this.particleCapacity = qualityParticleCaps[quality];
    this.status.particles = this.particleCapacity;
    this.resetToken = 1;
    this.createResources();
    this.createPipelines();
    this.uploadShowInstructions();
  }

  triggerBurst() {
    if (!this.device) {
      this.queuedManualBurst = true;
      this.status.instructions = 18;
      return;
    }
    this.manualBurstSequence += 1;
    this.lastManualBurstTime = performance.now();
    const loopTime = ((performance.now() - this.startTime) / 1000) % 24;
    this.uploadShowInstructions(true, Math.min(loopTime + 0.04, 23.2));
  }

  private configureCanvas() {
    const device = this.requireDevice();
    const context = this.requireContext();
    this.presentationFormat = navigator.gpu.getPreferredCanvasFormat();
    const forceHdrCanvas = new URLSearchParams(window.location.search).get("hdr") === "1";
    this.useHdrCanvas = this.hdrDisplayAvailable && forceHdrCanvas;
    const canvasConfig = {
      device,
      format: this.useHdrCanvas ? "rgba16float" : this.presentationFormat,
      colorSpace: this.p3Available ? "display-p3" : "srgb",
      alphaMode: "opaque",
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
      toneMapping: { mode: this.useHdrCanvas ? "extended" : "standard" },
    } as GPUCanvasConfiguration & {
      toneMapping?: { mode: "standard" | "extended" };
    };
    context.configure(canvasConfig);
    this.status.hdr = this.useHdrCanvas
      ? `HDR Extended ${canvasConfig.colorSpace}`
      : `Internal HDR -> SDR ${canvasConfig.colorSpace}`;
  }

  private createResources() {
    const device = this.requireDevice();
    const width = Math.max(1, Math.floor(this.canvas.clientWidth * devicePixelRatio));
    const height = Math.max(1, Math.floor(this.canvas.clientHeight * devicePixelRatio));
    this.canvas.width = width;
    this.canvas.height = height;

    this.hdrTexture?.destroy();
    this.depthTexture?.destroy();
    this.hdrTexture = device.createTexture({
      label: "HDR scene color",
      size: [width, height],
      format: this.hdrFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.hdrView = this.hdrTexture.createView();
    this.depthTexture = device.createTexture({
      label: "Scene depth",
      size: [width, height],
      format: "depth24plus",
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.depthView = this.depthTexture.createView();
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });

    this.frameBuffer = device.createBuffer({
      label: "Frame uniforms",
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.compositeFrameBuffer = device.createBuffer({
      label: "Composite uniforms",
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.instructionBuffer = device.createBuffer({
      label: "Batched firework instructions",
      size: maxInstructions * instructionStride,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.particleBuffer = device.createBuffer({
      label: "GPU particle pool",
      size: this.particleCapacity * 64,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.counterBuffer = device.createBuffer({
      label: "GPU particle counters",
      size: 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    device.queue.writeBuffer(this.counterBuffer, 0, new Uint32Array([0, 0, 0, 0]));
    const clearEncoder = device.createCommandEncoder();
    clearEncoder.clearBuffer(this.particleBuffer);
    device.queue.submit([clearEncoder.finish()]);
  }

  private createPipelines() {
    const device = this.requireDevice();
    const computeModule = device.createShaderModule({ code: computeShader });
    const renderModule = device.createShaderModule({ code: renderShader });
    const compositeModule = device.createShaderModule({ code: compositeShader });

    const computeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      ],
    });
    const renderLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      ],
    });
    const compositeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      ],
    });

    const computePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [computeLayout] });
    this.resetPipeline = device.createComputePipeline({
      label: "Reset counters",
      layout: computePipelineLayout,
      compute: { module: computeModule, entryPoint: "reset" },
    });
    this.spawnPipeline = device.createComputePipeline({
      label: "GPU instruction scheduler and particle spawn",
      layout: computePipelineLayout,
      compute: { module: computeModule, entryPoint: "spawn" },
    });
    this.updatePipeline = device.createComputePipeline({
      label: "GPU particle update with wind",
      layout: computePipelineLayout,
      compute: { module: computeModule, entryPoint: "update" },
    });

    this.renderPipeline = device.createRenderPipeline({
      label: "HDR particle renderer",
      layout: device.createPipelineLayout({ bindGroupLayouts: [renderLayout] }),
      vertex: { module: renderModule, entryPoint: "vs" },
      fragment: {
        module: renderModule,
        entryPoint: "fs",
        targets: [
          {
            format: this.hdrFormat,
            blend: {
              color: { srcFactor: "one", dstFactor: "one", operation: "add" },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
            },
          },
        ],
      },
      primitive: { topology: "triangle-list" },
      depthStencil: {
        format: "depth24plus",
        depthWriteEnabled: false,
        depthCompare: "less-equal",
      },
    });

    this.compositePipeline = device.createRenderPipeline({
      label: "HDR/SDR composite",
      layout: device.createPipelineLayout({ bindGroupLayouts: [compositeLayout] }),
      vertex: { module: compositeModule, entryPoint: "vs" },
      fragment: {
        module: compositeModule,
        entryPoint: "fs",
        targets: [{ format: this.useHdrCanvas ? "rgba16float" : this.presentationFormat }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.createBindGroups();
  }

  private createBindGroups() {
    const device = this.requireDevice();
    this.computeBindGroup = device.createBindGroup({
      layout: this.requirePipeline(this.resetPipeline).getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.requireBuffer(this.frameBuffer) } },
        { binding: 1, resource: { buffer: this.requireBuffer(this.instructionBuffer) } },
        { binding: 2, resource: { buffer: this.requireBuffer(this.particleBuffer) } },
        { binding: 3, resource: { buffer: this.requireBuffer(this.counterBuffer) } },
      ],
    });
    this.renderBindGroup = device.createBindGroup({
      layout: this.requirePipeline(this.renderPipeline).getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.requireBuffer(this.frameBuffer) } },
        { binding: 1, resource: { buffer: this.requireBuffer(this.particleBuffer) } },
      ],
    });
    this.compositeBindGroup = device.createBindGroup({
      layout: this.requirePipeline(this.compositePipeline).getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.requireValue(this.hdrView) },
        { binding: 1, resource: this.requireValue(this.sampler) },
        { binding: 2, resource: { buffer: this.requireBuffer(this.compositeFrameBuffer) } },
      ],
    });
  }

  private uploadShowInstructions(singleBurst = false, burstStartTime = 0.04) {
    const device = this.requireDevice();
    const data = new Float32Array(maxInstructions * instructionFloatCount);
    const eventCount = singleBurst ? 18 : maxInstructions;
    for (let i = 0; i < eventCount; i += 1) {
      const t = singleBurst ? burstStartTime + i * 0.055 : 0.45 + i * 0.33;
      const angle = i * 2.399963;
      const radius = singleBurst ? 4 + (i % 3) * 3 : 36 + (i % 9) * 4.5;
      const base = i * instructionFloatCount;
      const colorA = palette(i);
      const colorB = palette(i + 5);
      data[base + 0] = t;
      data[base + 1] = 1;
      data[base + 2] = 12_345 + i * 9_973 + this.manualBurstSequence * 65_537;
      data[base + 3] = 0;
      data.set(
        [
          Math.cos(angle) * radius,
          singleBurst ? 46 + (i % 4) * 5 : 32 + (i % 7) * 8,
          Math.sin(angle) * radius,
          0,
        ],
        base + 4,
      );
      data.set(
        [
          Math.cos(angle + 1.2) * (singleBurst ? 3 : 8),
          singleBurst ? 8 + (i % 4) * 2 : 18 + (i % 5) * 3,
          Math.sin(angle - 0.4) * (singleBurst ? 3 : 8),
          singleBurst ? 72 + (i % 6) * 8 : 28 + (i % 6) * 7,
        ],
        base + 8,
      );
      data.set([0, 0, 0, 1], base + 12);
      data.set([colorA[0], colorA[1], colorA[2], singleBurst ? 5.5 + (i % 4) * 1.4 : 2.2 + (i % 4) * 0.8], base + 16);
      data.set([colorB[0], colorB[1], colorB[2], 0.5], base + 20);
      data.set(
        [
          singleBurst ? 32 + (i % 5) * 7 : 18 + (i % 5) * 4,
          singleBurst ? 7900 : 1900 + (i % 5) * 520,
          singleBurst ? 4.8 + (i % 3) * 0.7 : 3.4 + (i % 3) * 0.9,
          singleBurst ? 0.34 + (i % 4) * 0.04 : 0.22 + (i % 4) * 0.03,
        ],
        base + 24,
      );
      data.set([0.985, 0.38, i % 4 === 0 ? 0.72 : 0.18, 0.8], base + 28);
      data.set([0, 0, 0, 0], base + 32);
    }
    device.queue.writeBuffer(this.requireBuffer(this.instructionBuffer), 0, data);
    this.status.instructions = eventCount;
  }

  private attachResize() {
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.device) return;
      this.createResources();
      this.createPipelines();
      this.uploadShowInstructions();
    });
    this.resizeObserver.observe(this.canvas);
  }

  private frame = () => {
    this.animationId = requestAnimationFrame(this.frame);
    const device = this.requireDevice();
    const context = this.requireContext();
    const now = performance.now();
    const elapsed = (now - this.startTime) / 1000;
    const loopTime = elapsed % 24;
    const deltaTime = Math.max(0.001, Math.min(0.033, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const wrapped = loopTime < this.previousTime;
    if (wrapped) this.resetToken = 1;

    const orbit = loopTime * 0.08;
    const camera = new Float32Array([
      Math.sin(orbit) * 145,
      54 + Math.sin(loopTime * 0.19) * 12,
      148 + Math.cos(orbit) * 38,
      0,
    ]);
    const frameData = new ArrayBuffer(64);
    const frameF32 = new Float32Array(frameData);
    const frameU32 = new Uint32Array(frameData);
    frameF32[0] = loopTime;
    frameF32[1] = deltaTime;
    frameF32[2] = wrapped ? 0 : this.previousTime;
    frameU32[3] = this.particleCapacity;
    frameU32[4] = this.status.instructions;
    frameU32[5] = maxSpawnPerInstruction;
    frameU32[6] = this.resetToken;
    frameF32.set(camera, 8);
    device.queue.writeBuffer(this.requireBuffer(this.frameBuffer), 0, frameData);
    device.queue.writeBuffer(
      this.requireBuffer(this.compositeFrameBuffer),
      0,
      new Float32Array([
        loopTime,
        this.useHdrCanvas ? 1 : 0,
        this.useHdrCanvas ? 1.0 : 0.82,
        200,
        (now - this.lastManualBurstTime) / 1000,
        this.manualBurstSequence,
        0,
        0,
      ]),
    );

    const encoder = device.createCommandEncoder();
    if (this.resetToken !== 0) {
      encoder.clearBuffer(this.requireBuffer(this.particleBuffer));
    }
    const resetPass = encoder.beginComputePass();
    resetPass.setPipeline(this.requirePipeline(this.resetPipeline));
    resetPass.setBindGroup(0, this.requireValue(this.computeBindGroup));
    resetPass.dispatchWorkgroups(1);
    resetPass.end();

    const spawnPass = encoder.beginComputePass();
    spawnPass.setPipeline(this.requirePipeline(this.spawnPipeline));
    spawnPass.setBindGroup(0, this.requireValue(this.computeBindGroup));
    spawnPass.dispatchWorkgroups(this.status.instructions, Math.ceil(maxSpawnPerInstruction / 16));
    spawnPass.end();

    const updatePass = encoder.beginComputePass();
    updatePass.setPipeline(this.requirePipeline(this.updatePipeline));
    updatePass.setBindGroup(0, this.requireValue(this.computeBindGroup));
    updatePass.dispatchWorkgroups(Math.ceil(this.particleCapacity / 256));
    updatePass.end();

    const renderPass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.requireValue(this.hdrView),
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
      depthStencilAttachment: {
        view: this.requireValue(this.depthView),
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "discard",
      },
    });
    renderPass.setPipeline(this.requirePipeline(this.renderPipeline));
    renderPass.setBindGroup(0, this.requireValue(this.renderBindGroup));
    renderPass.draw(6, this.particleCapacity);
    renderPass.end();

    const compositePass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    compositePass.setPipeline(this.requirePipeline(this.compositePipeline));
    compositePass.setBindGroup(0, this.requireValue(this.compositeBindGroup));
    compositePass.draw(3);
    compositePass.end();

    device.queue.submit([encoder.finish()]);
    this.previousTime = loopTime;
    this.resetToken = 0;
    this.status.particles = this.particleCapacity;
  };

  private installFallback(reason: string) {
    cancelAnimationFrame(this.animationId);
    this.status.mode = "fallback";
    this.status.hdr = reason;
    const context = this.canvas.getContext("2d");
    if (!context) return;
    const draw = () => {
      this.animationId = requestAnimationFrame(draw);
      const width = (this.canvas.width = Math.floor(this.canvas.clientWidth * devicePixelRatio));
      const height = (this.canvas.height = Math.floor(this.canvas.clientHeight * devicePixelRatio));
      const t = performance.now() * 0.001;
      const gradient = context.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, "#07111f");
      gradient.addColorStop(0.56, "#080b10");
      gradient.addColorStop(1, "#03130f");
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      for (let i = 0; i < 160; i += 1) {
        const x = Math.abs(((Math.sin(i * 12.989 + t) * 43758.5453) % 1) * width);
        const y = Math.abs(((Math.sin(i * 7.17 + t * 0.2) * 129.2) % 1) * height * 0.72);
        context.fillStyle = `hsla(${(i * 31 + t * 80) % 360}, 95%, 72%, 0.72)`;
        context.beginPath();
        context.arc(x, y, 2 + (i % 5), 0, Math.PI * 2);
        context.fill();
      }
    };
    draw();
  }

  private requireDevice(): GPUDevice {
    return this.requireValue(this.device);
  }

  private requireContext(): GPUCanvasContext {
    return this.requireValue(this.context);
  }

  private requireBuffer(buffer: GPUBuffer | undefined): GPUBuffer {
    return this.requireValue(buffer);
  }

  private requirePipeline<T extends GPUComputePipeline | GPURenderPipeline>(pipeline: T | undefined): T {
    return this.requireValue(pipeline);
  }

  private requireValue<T>(value: T | undefined | null): T {
    if (!value) throw new Error("FireworksHDR resource was used before initialization");
    return value;
  }
}

function palette(index: number): [number, number, number] {
  const colors: Array<[number, number, number]> = [
    [1.0, 0.46, 0.22],
    [0.32, 0.75, 1.0],
    [1.0, 0.18, 0.42],
    [0.55, 1.0, 0.58],
    [1.0, 0.88, 0.36],
    [0.72, 0.44, 1.0],
    [0.95, 0.97, 1.0],
  ];
  return colors[index % colors.length];
}

const canvas = document.querySelector<HTMLCanvasElement>("#app");
const visualLayer = document.querySelector<HTMLElement>("#visual-layer");
const gpuStatus = document.querySelector<HTMLSpanElement>("#gpu-status");
const hdrStatus = document.querySelector<HTMLSpanElement>("#hdr-status");
const particleStatus = document.querySelector<HTMLSpanElement>("#particle-status");
const instructionStatus = document.querySelector<HTMLSpanElement>("#instruction-status");
const burstStatus = document.querySelector<HTMLSpanElement>("#burst-status");
const keyStatus = document.querySelector<HTMLSpanElement>("#key-status");
const burstButton = document.querySelector<HTMLButtonElement>("#burst-button");
const autoLaunchToggle = document.querySelector<HTMLInputElement>("#auto-launch-toggle");

if (
  !canvas ||
  !visualLayer ||
  !gpuStatus ||
  !hdrStatus ||
  !particleStatus ||
  !instructionStatus ||
  !burstStatus ||
  !keyStatus ||
  !burstButton ||
  !autoLaunchToggle
) {
  throw new Error("FireworksHDR DOM is incomplete");
}

const app = new FireworksGpuApp(canvas);
const threeScene = new ThreeFireworksScene(visualLayer);
const gpuStatusEl = gpuStatus;
const hdrStatusEl = hdrStatus;
const particleStatusEl = particleStatus;
const instructionStatusEl = instructionStatus;
const burstStatusEl = burstStatus;
const keyStatusEl = keyStatus;
const burstButtonEl = burstButton;
const autoLaunchToggleEl = autoLaunchToggle;
let burstPulseUntil = 0;
let keyPulseUntil = 0;
void app.init();

threeScene.setAutoLaunchEnabled(autoLaunchToggleEl.checked);

burstButtonEl.addEventListener("click", () => {
  app.triggerBurst();
  threeScene.triggerBurst();
  burstPulseUntil = performance.now() + 1400;
});

autoLaunchToggleEl.addEventListener("change", () => {
  threeScene.setAutoLaunchEnabled(autoLaunchToggleEl.checked);
});

window.addEventListener("keydown", (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || event.metaKey || event.ctrlKey || event.altKey || event.repeat) {
    return;
  }
  const key = event.key.toUpperCase();
  if (!/^[A-Z]$/.test(key)) return;
  const recipeLabel = threeScene.triggerKeyFirework(key);
  if (!recipeLabel) return;
  app.triggerBurst();
  burstPulseUntil = performance.now() + 1400;
  keyPulseUntil = performance.now() + 1800;
  keyStatusEl.textContent = `Key ${recipeLabel} fired`;
  keyStatusEl.dataset.active = "true";
});

function updateHud() {
  const stats = app.getStats();
  gpuStatusEl.textContent = stats.mode === "webgpu" ? "WebGPU active" : "Fallback active";
  hdrStatusEl.textContent = stats.hdr;
  particleStatusEl.textContent = `Particles ${stats.particles.toLocaleString()}`;
  instructionStatusEl.textContent = `Instructions ${stats.instructions}`;
  const burstActive = performance.now() < burstPulseUntil;
  burstStatusEl.textContent = burstActive ? "Burst fired" : "Burst ready";
  burstStatusEl.dataset.active = String(burstActive);
  if (performance.now() >= keyPulseUntil && keyStatusEl.dataset.active === "true") {
    keyStatusEl.textContent = "Key A-Z ready";
    keyStatusEl.dataset.active = "false";
  }
  document.body.dataset.gpuStatus = stats.mode;
  document.body.dataset.hdrStatus = stats.hdr;
  requestAnimationFrame(updateHud);
}

updateHud();
