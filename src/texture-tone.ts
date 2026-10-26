import * as THREE from 'three';

function rgb565(value: number): [number, number, number] {
  return [
    ((value >>> 11) & 31) * 255 / 31,
    ((value >>> 5) & 63) * 255 / 63,
    (value & 31) * 255 / 31,
  ];
}

function colorLuminance(color: readonly number[]): number {
  return 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
}

function gammaForAverage(average: number): number {
  const lift = THREE.MathUtils.clamp((70 - average) / 38, 0, 1);
  return Math.round((1 - 0.5 * lift) * 20) / 20;
}

/** Samples the image used by an imported GLB without changing its source pixels. */
export function darkImageTextureGamma(texture: THREE.Texture): number {
  const image = texture.image as CanvasImageSource | undefined;
  if (!image) return 1;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return 1;
    context.clearRect(0, 0, 64, 64);
    context.drawImage(image, 0, 0, 64, 64);
    const pixels = context.getImageData(0, 0, 64, 64).data;
    let luminance = 0;
    let coverage = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3] / 255;
      if (alpha < 0.05) continue;
      luminance += colorLuminance([pixels[i], pixels[i + 1], pixels[i + 2]]) * alpha;
      coverage += alpha;
    }
    return coverage >= 4 ? gammaForAverage(luminance / coverage) : 1;
  } catch {
    // Unsupported or unreadable image sources retain their original appearance.
    return 1;
  }
}

/** Returns 1 for ordinary textures and a smaller shader exponent for genuinely dark atlases. */
export function darkTextureGamma(texture: THREE.CompressedTexture): number {
  const format = texture.format;
  const dxt1 = format === THREE.RGB_S3TC_DXT1_Format;
  const dxt3 = format === THREE.RGBA_S3TC_DXT3_Format;
  const dxt5 = format === THREE.RGBA_S3TC_DXT5_Format;
  if (!dxt1 && !dxt3 && !dxt5) return 1;

  // An 8×8 mip captures the atlas's overall color without reading the full DDS.
  const mip = [...texture.mipmaps].reverse().find((item) => item.width >= 8 && item.height >= 8)
    ?? texture.mipmaps.at(-1);
  if (!mip) return 1;
  const data = mip.data as Uint8Array;
  const blockSize = dxt1 ? 8 : 16;
  const blocksX = Math.ceil(mip.width / 4);
  const blocksY = Math.ceil(mip.height / 4);
  const stride = Math.max(1, Math.ceil(Math.sqrt(blocksX * blocksY / 64)));
  let luminance = 0;
  let coverage = 0;

  for (let by = 0; by < blocksY; by += stride) {
    for (let bx = 0; bx < blocksX; bx += stride) {
      const start = (by * blocksX + bx) * blockSize;
      const colorStart = start + blockSize - 8;
      if (colorStart + 8 > data.length) return 1;
      const first = data[colorStart] | (data[colorStart + 1] << 8);
      const second = data[colorStart + 2] | (data[colorStart + 3] << 8);
      const a = rgb565(first);
      const b = rgb565(second);
      const fourColors = !dxt1 || first > second;
      const palette = [
        a,
        b,
        a.map((value, channel) => fourColors ? (2 * value + b[channel]) / 3 : (value + b[channel]) / 2),
        fourColors ? a.map((value, channel) => (value + 2 * b[channel]) / 3) : [0, 0, 0],
      ];
      const colorBits = (data[colorStart + 4] | (data[colorStart + 5] << 8)
        | (data[colorStart + 6] << 16) | (data[colorStart + 7] << 24)) >>> 0;

      let alphaBits = 0n;
      if (dxt5) {
        for (let byte = 0; byte < 6; byte++) alphaBits |= BigInt(data[start + 2 + byte]) << BigInt(byte * 8);
      }
      const alpha0 = data[start];
      const alpha1 = data[start + 1];
      const alphaPalette = alpha0 > alpha1
        ? [alpha0, alpha1, ...Array.from({ length: 6 }, (_, i) => ((6 - i) * alpha0 + (i + 1) * alpha1) / 7)]
        : [alpha0, alpha1, ...Array.from({ length: 4 }, (_, i) => ((4 - i) * alpha0 + (i + 1) * alpha1) / 5), 0, 255];

      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          if (bx * 4 + x >= mip.width || by * 4 + y >= mip.height) continue;
          const pixel = y * 4 + x;
          const colorIndex = (colorBits >>> (pixel * 2)) & 3;
          let alpha = 1;
          if (dxt1 && !fourColors && colorIndex === 3) alpha = 0;
          else if (dxt3) alpha = ((data[start + (pixel >>> 1)] >>> ((pixel & 1) * 4)) & 15) / 15;
          else if (dxt5) alpha = alphaPalette[Number((alphaBits >> BigInt(pixel * 3)) & 7n)] / 255;
          luminance += colorLuminance(palette[colorIndex]) * alpha;
          coverage += alpha;
        }
      }
    }
  }

  if (coverage < 4) return 1;
  return gammaForAverage(luminance / coverage);
}
