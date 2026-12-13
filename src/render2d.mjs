// MeshForge 零 GPU CPU 软件光栅化四视图质检渲染器（专为多模态大模型视觉闭环打造）
// 几十毫秒在纯内存输出带 Z-Buffer 光照、线框、挂点十字标、碰撞盒的四视图 PNG
import { sub3, add3, cross3, dot3, norm3, clamp } from './math.mjs';
import { MATERIAL_PRESETS, encodePNG } from './pbr.mjs';

function makeCamera(eye, target, up = [0, 1, 0]) {
  const fwd = norm3(sub3(target, eye));
  let right = cross3(fwd, up);
  if (Math.hypot(right[0], right[1], right[2]) < 1e-5) {
    right = cross3(fwd, [0, 0, 1]);
  }
  right = norm3(right);
  const trueUp = cross3(right, fwd);
  return { eye, fwd, right, up: trueUp };
}

function drawLine(rgba, w, h, x0, y0, x1, y1, color) {
  let ix0 = Math.round(x0), iy0 = Math.round(y0);
  const ix1 = Math.round(x1), iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0), dy = Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1, sy = iy0 < iy1 ? 1 : -1;
  let err = dx - dy;
  let guard = 0;
  while (guard++ < 2000) {
    if (ix0 >= 0 && ix0 < w && iy0 >= 0 && iy0 < h) {
      const idx = (iy0 * w + ix0) * 4;
      rgba[idx] = color[0];
      rgba[idx + 1] = color[1];
      rgba[idx + 2] = color[2];
      rgba[idx + 3] = 255;
    }
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; ix0 += sx; }
    if (e2 < dx) { err += dx; iy0 += sy; }
  }
}

function drawRectBorder(rgba, w, h, x, y, rw, rh, color) {
  drawLine(rgba, w, h, x, y, x + rw - 1, y, color);
  drawLine(rgba, w, h, x + rw - 1, y, x + rw - 1, y + rh - 1, color);
  drawLine(rgba, w, h, x + rw - 1, y + rh - 1, x, y + rh - 1, color);
  drawLine(rgba, w, h, x, y + rh - 1, x, y, color);
}

// 渲染单个视口
function renderViewport(rgba, fullW, fullH, vx, vy, vw, vh, asset, viewCfg) {
  const zbuf = new Float32Array(vw * vh).fill(Infinity);
  const b = asset.collider;
  const center = b.center;
  const maxDim = Math.max(0.2, b.size[0], b.size[1], b.size[2]);

  // 渐变暗色工作室背景 + 细微参考网格
  for (let y = 0; y < vh; y++) {
    const t = y / vh;
    const bgR = Math.round(16 + (1 - t) * 14);
    const bgG = Math.round(20 + (1 - t) * 18);
    const bgB = Math.round(28 + (1 - t) * 24);
    for (let x = 0; x < vw; x++) {
      const grid = (x % 32 === 0 || y % 32 === 0) ? 6 : 0;
      const idx = ((vy + y) * fullW + (vx + x)) * 4;
      rgba[idx] = bgR + grid;
      rgba[idx + 1] = bgG + grid;
      rgba[idx + 2] = bgB + grid;
      rgba[idx + 3] = 255;
    }
  }

  const dist = maxDim * 1.52;
  const eye = add3(center, [viewCfg.dir[0] * dist, viewCfg.dir[1] * dist, viewCfg.dir[2] * dist]);
  const cam = makeCamera(eye, center, viewCfg.up || [0, 1, 0]);
  const lightDir = norm3([0.55, 0.80, 0.45]);
  const rimDir = norm3([-0.65, 0.35, -0.55]);

  const orthoScale = Math.min(vw, vh) * 0.84 / maxDim;
  const fovScale = Math.min(vw, vh) * 1.08;

  const project = (p) => {
    const rel = sub3(p, cam.eye);
    const cx = dot3(rel, cam.right);
    const cy = dot3(rel, cam.up);
    const cz = dot3(rel, cam.fwd);
    if (viewCfg.perspective) {
      const z = Math.max(0.05, cz);
      return [vw * 0.5 + (cx / z) * fovScale, vh * 0.5 - (cy / z) * fovScale, z];
    }
    return [vw * 0.5 + cx * orthoScale, vh * 0.5 - cy * orthoScale, cz];
  };

  // 计算每个部件的世界偏移（支持简单骨骼层级累加）
  const boneMap = new Map(asset.bones.map(bn => [bn.name, bn]));
  const getWorldOffset = (parentName) => {
    let ox = 0, oy = 0, oz = 0;
    let cur = parentName;
    let guard = 0;
    while (cur && boneMap.has(cur) && guard++ < 16) {
      const bn = boneMap.get(cur);
      ox += bn.pos[0]; oy += bn.pos[1]; oz += bn.pos[2];
      cur = bn.parent;
    }
    return [ox, oy, oz];
  };

  const lodIdx = viewCfg.lodIndex ?? 0;

  for (const part of asset.parts) {
    const mesh = part.lodMeshes[Math.min(lodIdx, part.lodMeshes.length - 1)];
    if (!mesh) continue;
    const preset = MATERIAL_PRESETS[mesh.material] || MATERIAL_PRESETS.gunmetal;
    const wOff = getWorldOffset(part.parent);
    const ox = part.pivot[0] + wOff[0];
    const oy = part.pivot[1] + wOff[1];
    const oz = part.pivot[2] + wOff[2];

    const worldPos = mesh.positions.map(p => [p[0] + ox, p[1] + oy, p[2] + oz]);
    const projPos = worldPos.map(project);

    for (let t = 0; t < mesh.triangleCount; t++) {
      const i0 = mesh.indices[t * 3];
      const i1 = mesh.indices[t * 3 + 1];
      const i2 = mesh.indices[t * 3 + 2];
      const p0 = projPos[i0], p1 = projPos[i1], p2 = projPos[i2];

      const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
      if (Math.abs(area) < 0.01) continue;

      // 面法线与光照计算（漫反射 + Blinn-Phong 高光 + 轮廓边缘光 + 自发光）
      const wp0 = worldPos[i0], wp1 = worldPos[i1], wp2 = worldPos[i2];
      let fn = norm3(cross3(sub3(wp1, wp0), sub3(wp2, wp0)));
      const viewDir = norm3(sub3(cam.eye, wp0));
      // 卡通描边网格需剔除背向面（外侧绕序已翻转，仅绘制朝向相机的内翻外扩边）
      if (part.isOutline) {
        if (dot3(fn, viewDir) <= 0) continue;
      } else if (dot3(fn, viewDir) < 0) {
        fn = [-fn[0], -fn[1], -fn[2]];
      }

      const ndl = Math.max(0, dot3(fn, lightDir));
      const rim = Math.pow(1 - Math.max(0, dot3(fn, viewDir)), 2.5) * 0.35;
      const halfVec = norm3(add3(lightDir, viewDir));
      const specPow = 8 + (1 - preset.roughness) * 56;
      const spec = Math.pow(Math.max(0, dot3(fn, halfVec)), specPow) * (0.35 + preset.metallic * 0.65);
      const backFill = Math.max(0, dot3(fn, rimDir)) * 0.25;

      const shade = 0.24 + ndl * 0.72 + backFill;
      const c0 = (mesh.colors && mesh.colors[i0]) || [1, 1, 1];
      const c1 = (mesh.colors && mesh.colors[i1]) || [1, 1, 1];
      const c2 = (mesh.colors && mesh.colors[i2]) || [1, 1, 1];
      const aoR = (c0[0] + c1[0] + c2[0]) / 3;
      const aoG = (c0[1] + c1[1] + c2[1]) / 3;
      const aoB = (c0[2] + c1[2] + c2[2]) / 3;

      const cr = clamp(preset.baseColor[0] * shade * aoR + spec * (0.4 + 0.6 * preset.baseColor[0]) + rim * 0.35 + preset.emissive[0] * 0.9, 0, 1) * 255;
      const cg = clamp(preset.baseColor[1] * shade * aoG + spec * (0.4 + 0.6 * preset.baseColor[1]) + rim * 0.45 + preset.emissive[1] * 0.9, 0, 1) * 255;
      const cb = clamp(preset.baseColor[2] * shade * aoB + spec * (0.4 + 0.6 * preset.baseColor[2]) + rim * 0.60 + preset.emissive[2] * 0.9, 0, 1) * 255;

      const minX = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0])));
      const maxX = Math.min(vw - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0])));
      const minY = Math.max(0, Math.floor(Math.min(p0[1], p1[1], p2[1])));
      const maxY = Math.min(vh - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1])));
      const invArea = 1 / area;

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const w0 = ((p1[0] - px) * (p2[1] - py) - (p2[0] - px) * (p1[1] - py)) * invArea;
          const w1 = ((p2[0] - px) * (p0[1] - py) - (p0[0] - px) * (p2[1] - py)) * invArea;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;

          const z = w0 * p0[2] + w1 * p1[2] + w2 * p2[2];
          const zi = py * vw + px;
          if (z < zbuf[zi]) {
            zbuf[zi] = z;
            const isEdge = viewCfg.wireframe && (w0 < 0.04 || w1 < 0.04 || w2 < 0.04);
            const idx = ((vy + py) * fullW + (vx + px)) * 4;
            if (isEdge) {
              rgba[idx] = Math.min(255, cr * 0.4 + 45);
              rgba[idx + 1] = Math.min(255, cg * 0.4 + 190);
              rgba[idx + 2] = Math.min(255, cb * 0.4 + 235);
            } else {
              rgba[idx] = cr;
              rgba[idx + 1] = cg;
              rgba[idx + 2] = cb;
            }
            rgba[idx + 3] = 255;
          }
        }
      }
    }
  }

  // 绘制挂点 Socket 绿色菱形十字标
  if (viewCfg.showSockets) {
    for (const s of asset.sockets) {
      const p = project(s.pos);
      const sx = vx + p[0], sy = vy + p[1];
      drawLine(rgba, fullW, fullH, sx - 6, sy, sx + 6, sy, [60, 255, 140]);
      drawLine(rgba, fullW, fullH, sx, sy - 6, sx, sy + 6, [60, 255, 140]);
      drawRectBorder(rgba, fullW, fullH, Math.round(sx - 3), Math.round(sy - 3), 7, 7, [60, 255, 140]);
    }
  }

  drawRectBorder(rgba, fullW, fullH, vx, vy, vw, vh, [55, 72, 98]);
}

/**
 * 渲染四视图质检 PNG（透视PBR / 正视带线框 / 侧视带挂点 / 顶视LOD对比）
 */
export function renderQuadViewPNG(asset, width = 960, height = 720) {
  const rgba = new Uint8Array(width * height * 4);
  const hw = width >> 1;
  const hh = height >> 1;

  // 左上：透视主视图（带光照质感）
  renderViewport(rgba, width, height, 0, 0, hw, hh, asset, {
    dir: norm3([0.75, 0.42, 0.85]),
    perspective: true,
    wireframe: false,
    showSockets: true,
    lodIndex: 0,
  });

  // 右上：侧视正交 + 拓扑线框
  renderViewport(rgba, width, height, hw, 0, hw, hh, asset, {
    dir: [1, 0, 0],
    perspective: false,
    wireframe: true,
    showSockets: true,
    lodIndex: 0,
  });

  // 左下：正视正交
  renderViewport(rgba, width, height, 0, hh, hw, hh, asset, {
    dir: [0, 0, 1],
    perspective: false,
    wireframe: false,
    showSockets: true,
    lodIndex: 0,
  });

  // 右下：斜背视角（LOD1 减面线框质检）
  renderViewport(rgba, width, height, hw, hh, hw, hh, asset, {
    dir: norm3([-0.7, 0.55, -0.7]),
    perspective: true,
    wireframe: true,
    showSockets: false,
    lodIndex: 1,
  });

  return encodePNG(width, height, rgba);
}
