// MeshForge 无 GPU 程序化 PBR 贴图烘焙器 + 零依赖 PNG 编码器
// 直接在 CPU 毫秒级生成 BaseColor / MetallicRoughness / Normal / Emissive 游戏级贴图
import zlib from 'node:zlib';
import { clamp, lerp, tileableFbm, tileableNoise } from './math.mjs';

// ===== 零依赖纯 Node.js PNG 编码器（支持 RGBA） =====
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ===== 游戏常用 PBR 材质预设库 =====
export const MATERIAL_PRESETS = {
  gunmetal: {
    baseColor: [0.18, 0.20, 0.23],
    accentColor: [0.30, 0.34, 0.39],
    metallic: 0.88,
    roughness: 0.36,
    emissive: [0, 0, 0],
    pattern: 'brushed_metal',
    bumpStrength: 1.4,
    seed: 11,
  },
  brushed_steel: {
    baseColor: [0.68, 0.72, 0.76],
    accentColor: [0.85, 0.88, 0.92],
    metallic: 0.95,
    roughness: 0.24,
    emissive: [0, 0, 0],
    pattern: 'brushed_metal',
    bumpStrength: 1.1,
    seed: 22,
  },
  titanium: {
    baseColor: [0.42, 0.45, 0.50],
    accentColor: [0.58, 0.62, 0.68],
    metallic: 0.90,
    roughness: 0.30,
    emissive: [0, 0, 0],
    pattern: 'panel_plates',
    bumpStrength: 2.0,
    seed: 33,
  },
  carbon_fiber: {
    baseColor: [0.09, 0.10, 0.12],
    accentColor: [0.20, 0.22, 0.26],
    metallic: 0.25,
    roughness: 0.34,
    emissive: [0, 0, 0],
    pattern: 'carbon_weave',
    bumpStrength: 1.6,
    seed: 44,
  },
  tactical_polymer: {
    baseColor: [0.14, 0.15, 0.16],
    accentColor: [0.22, 0.23, 0.25],
    metallic: 0.05,
    roughness: 0.68,
    emissive: [0, 0, 0],
    pattern: 'grip_stipple',
    bumpStrength: 1.8,
    seed: 55,
  },
  military_olive: {
    baseColor: [0.22, 0.26, 0.19],
    accentColor: [0.31, 0.35, 0.26],
    metallic: 0.35,
    roughness: 0.52,
    emissive: [0, 0, 0],
    pattern: 'panel_plates',
    bumpStrength: 1.7,
    seed: 66,
  },
  gold_trim: {
    baseColor: [0.86, 0.68, 0.25],
    accentColor: [0.96, 0.82, 0.42],
    metallic: 0.96,
    roughness: 0.22,
    emissive: [0, 0, 0],
    pattern: 'brushed_metal',
    bumpStrength: 0.9,
    seed: 77,
  },
  worn_bronze: {
    baseColor: [0.46, 0.32, 0.18],
    accentColor: [0.64, 0.48, 0.28],
    metallic: 0.85,
    roughness: 0.40,
    emissive: [0, 0, 0],
    pattern: 'hammered',
    bumpStrength: 2.2,
    seed: 88,
  },
  obsidian_blade: {
    baseColor: [0.11, 0.12, 0.16],
    accentColor: [0.32, 0.38, 0.48],
    metallic: 0.92,
    roughness: 0.18,
    emissive: [0, 0, 0],
    pattern: 'damascus',
    bumpStrength: 1.5,
    seed: 99,
  },
  leather_grip: {
    baseColor: [0.26, 0.15, 0.09],
    accentColor: [0.38, 0.23, 0.14],
    metallic: 0.0,
    roughness: 0.76,
    emissive: [0, 0, 0],
    pattern: 'leather',
    bumpStrength: 2.0,
    seed: 101,
  },
  cyber_cyan_glow: {
    baseColor: [0.06, 0.78, 0.95],
    accentColor: [0.65, 0.96, 1.0],
    metallic: 0.1,
    roughness: 0.15,
    emissive: [0.10, 0.85, 1.0],
    pattern: 'energy_hex',
    bumpStrength: 1.0,
    seed: 112,
  },
  cyber_amber_glow: {
    baseColor: [0.98, 0.56, 0.08],
    accentColor: [1.0, 0.85, 0.45],
    metallic: 0.1,
    roughness: 0.15,
    emissive: [1.0, 0.52, 0.06],
    pattern: 'energy_hex',
    bumpStrength: 1.0,
    seed: 123,
  },
  crimson_core: {
    baseColor: [0.92, 0.10, 0.18],
    accentColor: [1.0, 0.45, 0.48],
    metallic: 0.15,
    roughness: 0.14,
    emissive: [1.0, 0.12, 0.20],
    pattern: 'energy_hex',
    bumpStrength: 1.2,
    seed: 134,
  },
  mech_white: {
    baseColor: [0.78, 0.81, 0.85],
    accentColor: [0.90, 0.92, 0.95],
    metallic: 0.30,
    roughness: 0.34,
    emissive: [0, 0, 0],
    pattern: 'panel_plates',
    bumpStrength: 2.0,
    seed: 145,
  },
  stone_brick: {
    baseColor: [0.34, 0.36, 0.40],
    accentColor: [0.50, 0.52, 0.56],
    metallic: 0.02,
    roughness: 0.88,
    emissive: [0, 0, 0],
    pattern: 'stone_brick',
    bumpStrength: 2.6,
    seed: 156,
  },
  mossy_stone: {
    baseColor: [0.24, 0.34, 0.25],
    accentColor: [0.42, 0.47, 0.38],
    metallic: 0.02,
    roughness: 0.90,
    emissive: [0, 0, 0],
    pattern: 'stone_brick',
    bumpStrength: 2.8,
    seed: 167,
  },
  oak_wood: {
    baseColor: [0.38, 0.23, 0.12],
    accentColor: [0.52, 0.34, 0.19],
    metallic: 0.0,
    roughness: 0.78,
    emissive: [0, 0, 0],
    pattern: 'wood_grain',
    bumpStrength: 2.1,
    seed: 178,
  },
  knight_blue: {
    baseColor: [0.14, 0.32, 0.72],
    accentColor: [0.24, 0.48, 0.88],
    metallic: 0.15,
    roughness: 0.55,
    emissive: [0, 0, 0],
    pattern: 'cloth_weave',
    bumpStrength: 1.2,
    seed: 189,
  },
  hero_skin: {
    baseColor: [0.88, 0.70, 0.56],
    accentColor: [0.95, 0.78, 0.65],
    metallic: 0.0,
    roughness: 0.62,
    emissive: [0, 0, 0],
    pattern: 'cloth_weave',
    bumpStrength: 0.4,
    seed: 199,
  },
  torch_fire: {
    baseColor: [1.0, 0.48, 0.08],
    accentColor: [1.0, 0.86, 0.26],
    metallic: 0.0,
    roughness: 0.20,
    emissive: [1.0, 0.45, 0.05],
    pattern: 'energy_hex',
    bumpStrength: 0.8,
    seed: 211,
  },
  cel_outline: {
    baseColor: [0.03, 0.03, 0.04],
    accentColor: [0.03, 0.03, 0.04],
    metallic: 0.0,
    roughness: 1.0,
    emissive: [0, 0, 0],
    pattern: 'solid',
    bumpStrength: 0.0,
    seed: 1,
  },
};

// 程序化高度与纹理图采样
function samplePattern(pattern, u, v, seed) {
  switch (pattern) {
    case 'brushed_metal': {
      const streak = tileableFbm(u * 0.5, v * 4.0, 8, 3, seed);
      const grime = tileableFbm(u, v, 4, 3, seed + 50);
      const h = streak * 0.65 + grime * 0.35;
      return { h, wear: grime };
    }
    case 'carbon_weave': {
      const freq = 24;
      const gx = (u * freq) % 1;
      const gy = (v * freq) % 1;
      const cell = (Math.floor(u * freq) + Math.floor(v * freq)) & 1;
      const wave = cell ? Math.sin(gx * Math.PI) : Math.sin(gy * Math.PI);
      return { h: 0.25 + 0.75 * wave, wear: 0.3 + 0.4 * wave };
    }
    case 'panel_plates': {
      const px = (u * 4) % 1;
      const py = (v * 4) % 1;
      const seam = (px < 0.035 || px > 0.965 || py < 0.035 || py > 0.965) ? 0.0 : 1.0;
      // 铆钉
      const rivet = ((Math.hypot(px - 0.12, py - 0.12) < 0.03) ||
                     (Math.hypot(px - 0.88, py - 0.12) < 0.03) ||
                     (Math.hypot(px - 0.12, py - 0.88) < 0.03) ||
                     (Math.hypot(px - 0.88, py - 0.88) < 0.03)) ? 1.25 : 1.0;
      const grime = tileableFbm(u, v, 6, 3, seed);
      return { h: seam * (0.75 + 0.15 * grime) * rivet, wear: seam < 0.5 ? 0.15 : 0.45 + 0.5 * grime };
    }
    case 'grip_stipple': {
      const n = tileableNoise(u, v, 48, 48, seed);
      const diag = Math.abs(Math.sin((u + v) * Math.PI * 16));
      return { h: 0.4 * n + 0.6 * diag, wear: 0.4 + 0.3 * n };
    }
    case 'damascus': {
      const warp = tileableFbm(u, v, 4, 4, seed);
      const bands = 0.5 + 0.5 * Math.sin((u * 10 + v * 6 + warp * 5.0) * Math.PI);
      return { h: 0.35 + 0.65 * bands, wear: bands };
    }
    case 'hammered': {
      const f1 = tileableFbm(u, v, 10, 4, seed);
      const f2 = tileableNoise(u, v, 16, 16, seed + 19);
      return { h: f1 * 0.6 + f2 * 0.4, wear: f1 };
    }
    case 'leather': {
      const f = tileableFbm(u, v, 14, 4, seed);
      const wrap = Math.abs(Math.sin((u * 2 + v * 6) * Math.PI));
      return { h: 0.3 + 0.5 * wrap + 0.2 * f, wear: 0.3 + 0.6 * f };
    }
    case 'energy_hex': {
      const pulse = 0.5 + 0.5 * Math.sin((u * 8 + v * 8) * Math.PI);
      const f = tileableFbm(u, v, 6, 3, seed);
      return { h: 0.5 + 0.5 * pulse, wear: 0.4 + 0.6 * (pulse * 0.7 + f * 0.3) };
    }
    case 'stone_brick': {
      const rows = 6;
      const cols = 3;
      const ry = Math.floor(v * rows);
      const offsetU = (ry & 1) ? 0.5 : 0.0;
      const bu = ((u * cols + offsetU) % 1 + 1) % 1;
      const bv = (v * rows) % 1;
      const mortar = (bu < 0.06 || bu > 0.94 || bv < 0.09 || bv > 0.91) ? 0.0 : 1.0;
      const rock = tileableFbm(u, v, 8, 4, seed);
      const brickTint = tileableNoise(Math.floor(u * cols + offsetU) / cols, ry / rows, 4, 4, seed + 17);
      return { h: mortar * (0.55 + 0.45 * rock), wear: mortar < 0.5 ? 0.12 : 0.25 + 0.45 * brickTint + 0.3 * rock };
    }
    case 'wood_grain': {
      const grain = tileableFbm(u * 0.4, v * 5.0, 8, 4, seed);
      const ring = 0.5 + 0.5 * Math.sin((u * 12 + grain * 4.5) * Math.PI);
      const plank = ((u * 4) % 1) < 0.04 ? 0.1 : 1.0;
      return { h: plank * (0.4 + 0.6 * ring), wear: plank * (0.25 + 0.75 * ring) };
    }
    case 'cloth_weave': {
      const w = 0.5 + 0.5 * Math.sin(u * Math.PI * 32) * Math.sin(v * Math.PI * 32);
      const f = tileableFbm(u, v, 6, 3, seed);
      return { h: 0.4 + 0.3 * w + 0.3 * f, wear: 0.35 + 0.65 * f };
    }
    case 'solid':
      return { h: 0.5, wear: 0.5 };
    default: {
      const f = tileableFbm(u, v, 8, 3, seed);
      return { h: f, wear: f };
    }
  }
}

// 缓存已烘焙的 PBR 贴图，避免重复计算
const textureCache = new Map();

// 预设颜色是线性空间（与 glTF baseColorFactor 口径一致），而 baseColorTexture 按规范是 sRGB 编码，
// 写贴图前必须做线性 → sRGB 转换，否则引擎解码后会暗约 4 倍，且与纯因子材质亮度对不上
export function linearToSrgb(c) {
  const x = clamp(c, 0, 1);
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function bakePBRTextures(matName, size = 128) {
  const key = `${matName}_${size}`;
  if (textureCache.has(key)) return textureCache.get(key);

  const preset = MATERIAL_PRESETS[matName] || MATERIAL_PRESETS.gunmetal;
  const albedo = new Uint8Array(size * size * 4);
  const mr = new Uint8Array(size * size * 4); // glTF 规范: G=Roughness, B=Metallic
  const normal = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const { h, wear } = samplePattern(preset.pattern, u, v, preset.seed);
      heights[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const r = clamp(lerp(preset.baseColor[0], preset.accentColor[0], wear), 0, 1);
      const g = clamp(lerp(preset.baseColor[1], preset.accentColor[1], wear), 0, 1);
      const b = clamp(lerp(preset.baseColor[2], preset.accentColor[2], wear), 0, 1);
      albedo[idx] = Math.round(linearToSrgb(r) * 255);
      albedo[idx + 1] = Math.round(linearToSrgb(g) * 255);
      albedo[idx + 2] = Math.round(linearToSrgb(b) * 255);
      albedo[idx + 3] = 255;

      // 粗糙度微扰：凸起处略光滑，凹缝处更粗糙
      const rough = clamp(preset.roughness + (0.5 - h) * 0.25, 0.06, 0.98);
      const metal = clamp(preset.metallic - (h < 0.2 ? 0.25 : 0), 0.0, 1.0);
      mr[idx] = 255; // R (Occlusion 备用)
      mr[idx + 1] = Math.round(rough * 255);
      mr[idx + 2] = Math.round(metal * 255);
      mr[idx + 3] = 255;
    }
  }

  // 中心差分从高度场计算切线空间法线贴图（glTF 约定：OpenGL 风格，+X 向右、+Y 向图像上方）
  // 图像行号 y 向下增长，故「向上」的高度梯度 = -(h[y+1] - h[y-1])，法线 Y 分量 = -∂h/∂up = +dy
  const strength = preset.bumpStrength;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      let nx = -dx, ny = dy, nz = 1.0;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const idx = (y * size + x) * 4;
      normal[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[idx + 3] = 255;
    }
  }

  const result = {
    preset,
    size,
    albedoPNG: encodePNG(size, size, albedo),
    mrPNG: encodePNG(size, size, mr),
    normalPNG: encodePNG(size, size, normal),
  };
  textureCache.set(key, result);
  return result;
}
