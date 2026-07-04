import { expect, test } from '@playwright/test';
import { inflateSync } from 'node:zlib';

test('fireworks simulator boots with GPU status, rendered canvas, and stats', async ({ page }) => {
  const gpuValidationMessages: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/WGSL|Invalid ShaderModule|Invalid ComputePipeline|Invalid RenderPipeline|Invalid CommandBuffer|WebGPU:/i.test(text)) {
      gpuValidationMessages.push(`${message.type()}: ${text}`);
    }
  });

  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');

  await expect(page.locator('body')).toBeVisible();

  await expect(page.locator('#gpu-status')).toContainText(/WebGPU|Fallback/);
  await expect(page.getByRole('button', { name: 'Launch random firework' })).toBeVisible();
  await expect(page.getByLabel('Auto launch')).toBeChecked();
  await expect(page.getByText('or use your A through Z keys on the keyboard to launch fireworks')).toBeVisible();

  const canvas = page.locator('canvas').first();
  await expect(canvas, 'expected a visible simulator canvas').toBeVisible();
  await expect
    .poll(() => canvasLooksRendered(canvas), {
      message: 'expected the simulator canvas to contain non-uniform rendered pixels',
      timeout: 15_000,
      intervals: [250, 500, 1_000],
    })
    .toBe(true);

  await expect
    .poll(() => countStatsTerms(visibleBodyText(page)), {
      message: 'expected simulator/debug stats such as particles, instructions, or gpu status',
    })
    .toBeGreaterThanOrEqual(2);

  expect(gpuValidationMessages, 'expected no WebGPU shader/pipeline validation warnings').toEqual([]);
});

test('default GPU pool stays available with minimal UI', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('#gpu-status')).toContainText(/WebGPU|Fallback/);
  await expect(page.locator('#particle-status')).toContainText('1,048,576');

  const canvas = page.locator('canvas').first();
  await expect
    .poll(() => canvasLooksRendered(canvas), {
      message: 'expected high-tier million-particle mode to keep rendering',
      timeout: 15_000,
      intervals: [500, 1_000],
    })
    .toBe(true);
});

test('random firework button gives immediate state feedback and keeps rendering', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');

  await page.getByRole('button', { name: 'Launch random firework' }).click();
  await expect(page.locator('#burst-status')).toContainText('Burst fired');
  await expect(page.locator('#instruction-status')).toContainText('18');

  const canvas = page.locator('canvas').first();
  await expect
    .poll(() => canvasLooksRendered(canvas), {
      message: 'expected manual burst to render visible pixels after click',
      timeout: 15_000,
      intervals: [250, 500, 1_000],
    })
    .toBe(true);
});

test('auto launch toggle is enabled by default and can pause the continuous show', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');

  const autoLaunch = page.getByLabel('Auto launch');
  await expect(autoLaunch).toBeChecked();
  await autoLaunch.uncheck();
  await expect(autoLaunch).not.toBeChecked();
  await autoLaunch.check();
  await expect(autoLaunch).toBeChecked();

  const threeCanvas = page.locator('#visual-layer canvas.three-scene');
  await expect
    .poll(() => canvasLooksRendered(threeCanvas), {
      message: 'expected auto launch enabled scene to keep rendering',
      timeout: 15_000,
      intervals: [250, 500, 1_000],
    })
    .toBe(true);
});

test('A-Z keyboard recipes trigger distinct runtime fireworks', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');

  await page.keyboard.press('A');
  await expect(page.locator('#burst-status')).toContainText('Burst fired');
  await expect(page.locator('#key-status')).toContainText('Key A Amber Crown fired');
  await expect(page.locator('#instruction-status')).toContainText(/18|64/);

  await page.keyboard.press('Z');
  await expect(page.locator('#key-status')).toContainText('Key Z Zenith Finale fired');

  const webgpuCanvas = page.locator('#app');
  await expect
    .poll(() => canvasLooksRendered(webgpuCanvas), {
      message: 'expected keyboard-triggered firework to keep the simulator rendering',
      timeout: 15_000,
      intervals: [250, 500, 1_000],
    })
    .toBe(true);

  const threeCanvas = page.locator('#visual-layer canvas.three-scene');
  await expect(threeCanvas).toBeVisible();
  await expect
    .poll(() => canvasLooksRendered(threeCanvas), {
      message: 'expected keyboard-triggered firework to render in the Three.js scene',
      timeout: 15_000,
      intervals: [250, 500, 1_000],
    })
    .toBe(true);
});

async function visibleBodyText(page: import('@playwright/test').Page): Promise<string> {
  return page.locator('body').evaluate((body) => body.textContent ?? '');
}

async function canvasLooksRendered(locator: import('@playwright/test').Locator): Promise<boolean> {
  const png = await locator.screenshot();
  const pixels = decodePng(png);

  let distinctSamples = 0;
  let litSamples = 0;
  let transparentSamples = 0;
  const first = pixels.data.slice(0, 4).join(',');
  const stride = Math.max(4, Math.floor((pixels.width * pixels.height * 4) / 2_000));

  for (let offset = 0; offset < pixels.data.length; offset += stride - (stride % 4)) {
    const r = pixels.data[offset];
    const g = pixels.data[offset + 1];
    const b = pixels.data[offset + 2];
    const a = pixels.data[offset + 3];
    if (a === 0) transparentSamples += 1;
    if (r + g + b > 24 && a > 0) litSamples += 1;
    if (`${r},${g},${b},${a}` !== first) distinctSamples += 1;
    if (distinctSamples >= 3 && litSamples >= 1) return true;
  }

  return transparentSamples === 0 && distinctSamples >= 3;
}

function countStatsTerms(textPromise: Promise<string>): Promise<number> {
  return textPromise.then((text) => {
    const matches = text.match(/\b(fps|frame|frames|particles?|active|spawn|draws?|passes|gpu|cpu|sim(?:ulation)?|ms)\b/gi);
    return new Set(matches?.map((match) => match.toLowerCase()) ?? []).size;
  });
}

function decodePng(buffer: Buffer): { width: number; height: number; data: Uint8Array } {
  const signature = '89504e470d0a1a0a';
  if (buffer.subarray(0, 8).toString('hex') !== signature) {
    throw new Error('Canvas screenshot was not a PNG');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format from canvas screenshot: bitDepth=${bitDepth}, colorType=${colorType}`);
  }

  const sourceBytesPerPixel = colorType === 6 ? 4 : 3;
  const targetBytesPerPixel = 4;
  const sourceStride = width * sourceBytesPerPixel;
  const inflated = inflateSync(Buffer.concat(idatChunks));
  const raw = new Uint8Array(width * height * sourceBytesPerPixel);
  const data = new Uint8Array(width * height * targetBytesPerPixel);
  let readOffset = 0;

  for (let y = 0; y < height; y += 1) {
    const filter = inflated[readOffset];
    readOffset += 1;
    const row = inflated.subarray(readOffset, readOffset + sourceStride);
    readOffset += sourceStride;
    unfilterRow(filter, row, raw, y, sourceStride, sourceBytesPerPixel);
  }

  for (let source = 0, target = 0; source < raw.length; source += sourceBytesPerPixel, target += targetBytesPerPixel) {
    data[target] = raw[source];
    data[target + 1] = raw[source + 1];
    data[target + 2] = raw[source + 2];
    data[target + 3] = sourceBytesPerPixel === 4 ? raw[source + 3] : 255;
  }

  return { width, height, data };
}

function unfilterRow(
  filter: number,
  row: Uint8Array,
  output: Uint8Array,
  y: number,
  stride: number,
  bytesPerPixel: number,
): void {
  const rowOffset = y * stride;
  const priorOffset = rowOffset - stride;

  for (let x = 0; x < stride; x += 1) {
    const left = x >= bytesPerPixel ? output[rowOffset + x - bytesPerPixel] : 0;
    const up = y > 0 ? output[priorOffset + x] : 0;
    const upLeft = y > 0 && x >= bytesPerPixel ? output[priorOffset + x - bytesPerPixel] : 0;
    const value = row[x];

    if (filter === 0) output[rowOffset + x] = value;
    else if (filter === 1) output[rowOffset + x] = (value + left) & 255;
    else if (filter === 2) output[rowOffset + x] = (value + up) & 255;
    else if (filter === 3) output[rowOffset + x] = (value + Math.floor((left + up) / 2)) & 255;
    else if (filter === 4) output[rowOffset + x] = (value + paeth(left, up, upLeft)) & 255;
    else throw new Error(`Unsupported PNG filter: ${filter}`);
  }
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const upLeftDistance = Math.abs(estimate - upLeft);

  if (leftDistance <= upDistance && leftDistance <= upLeftDistance) return left;
  if (upDistance <= upLeftDistance) return up;
  return upLeft;
}
