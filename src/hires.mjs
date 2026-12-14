// MeshForge v3 精细化几何算法内核（零依赖纯数学）：
// 1. Loop 平滑细分曲面 (subdivideLoop) — 把粗模瞬间变成流线型光滑曲面
// 2. 3D Catmull-Rom 样条变截面扫掠 (createSweep) — 采用最小扭转标架(RMF)，杜绝管道打结
// 3. 多段平滑圆角盒 (createRoundedBox) — 真实圆弧高光过渡带
// 4. 几何曲率边缘磨损 + 缝隙 AO 自动烘焙 (bakeCurvatureAO) — 写入顶点色 COLOR_0
import { add3, sub3, scale3, dot3, cross3, norm3, len3, clamp, lerp } from './math.mjs';

/**
 * Loop 平滑细分曲面（支持多次迭代，瞬间将方块/低模转化为丝滑流线型精细曲面）
 */
export function applyLoopSubdivision(mesh, iterations = 1) {
  const iters = clamp(Math.round(iterations), 1, 3);
  for (let iter = 0; iter < iters; iter++) {
    // 1. 先按空间位置焊接重合顶点（打破硬边拆分，保证细分曲面连续不裂开）
    const weldedPos = [];
    const weldedUv = [];
    const oldToWeld = new Int32Array(mesh.positions.length);
    const posMap = new Map();
    const keyOf = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;

    for (let i = 0; i < mesh.positions.length; i++) {
      const p = mesh.positions[i];
      const k = keyOf(p);
      let wi = posMap.get(k);
      if (wi === undefined) {
        wi = weldedPos.length;
        posMap.set(k, wi);
        weldedPos.push([p[0], p[1], p[2]]);
        weldedUv.push(mesh.uvs[i] ? [...mesh.uvs[i]] : [0, 0]);
      }
      oldToWeld[i] = wi;
    }

    const tris = [];
    for (let t = 0; t < mesh.triangleCount; t++) {
      const a = oldToWeld[mesh.indices[t * 3]];
      const b = oldToWeld[mesh.indices[t * 3 + 1]];
      const c = oldToWeld[mesh.indices[t * 3 + 2]];
      if (a !== b && b !== c && c !== a) tris.push([a, b, c]);
    }

    // 2. 建立邻接关系与共享边对顶映射
    const vCount = weldedPos.length;
    const neighbors = Array.from({ length: vCount }, () => new Set());
    const edgeOpps = new Map(); // "min_max" -> [opp1, opp2]
    const edgeKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

    for (const [a, b, c] of tris) {
      neighbors[a].add(b); neighbors[a].add(c);
      neighbors[b].add(a); neighbors[b].add(c);
      neighbors[c].add(a); neighbors[c].add(b);
      for (const [u, v, opp] of [[a, b, c], [b, c, a], [c, a, b]]) {
        const ek = edgeKey(u, v);
        let list = edgeOpps.get(ek);
        if (!list) { list = []; edgeOpps.set(ek, list); }
        list.push(opp);
      }
    }

    // 3. 计算旧顶点的 Loop 平滑松弛新位置
    const newPos = new Array(vCount);
    const newUv = weldedUv.map(u => [...u]);
    for (let i = 0; i < vCount; i++) {
      const nbs = [...neighbors[i]];
      const n = nbs.length;
      if (n < 3) {
        newPos[i] = [...weldedPos[i]];
        continue;
      }
      // 检测是否为边界点
      const boundaryNbs = nbs.filter(nb => (edgeOpps.get(edgeKey(i, nb))?.length || 0) === 1);
      if (boundaryNbs.length >= 2) {
        const p = weldedPos[i];
        const b0 = weldedPos[boundaryNbs[0]], b1 = weldedPos[boundaryNbs[1]];
        newPos[i] = [
          0.75 * p[0] + 0.125 * (b0[0] + b1[0]),
          0.75 * p[1] + 0.125 * (b0[1] + b1[1]),
          0.75 * p[2] + 0.125 * (b0[2] + b1[2]),
        ];
      } else {
        const beta = n === 3 ? 3 / 16 : (3 / (8 * n));
        let sx = 0, sy = 0, sz = 0;
        for (const nb of nbs) {
          sx += weldedPos[nb][0]; sy += weldedPos[nb][1]; sz += weldedPos[nb][2];
        }
        const wSelf = 1 - n * beta;
        newPos[i] = [
          wSelf * weldedPos[i][0] + beta * sx,
          wSelf * weldedPos[i][1] + beta * sy,
          wSelf * weldedPos[i][2] + beta * sz,
        ];
      }
    }

    // 4. 为每条边生成 Loop 新边中点
    const edgeVert = new Map();
    const getEdgeVert = (a, b) => {
      const ek = edgeKey(a, b);
      if (edgeVert.has(ek)) return edgeVert.get(ek);
      const pa = weldedPos[a], pb = weldedPos[b];
      const opps = edgeOpps.get(ek) || [];
      let p;
      if (opps.length === 2) {
        const o0 = weldedPos[opps[0]], o1 = weldedPos[opps[1]];
        p = [
          0.375 * (pa[0] + pb[0]) + 0.125 * (o0[0] + o1[0]),
          0.375 * (pa[1] + pb[1]) + 0.125 * (o0[1] + o1[1]),
          0.375 * (pa[2] + pb[2]) + 0.125 * (o0[2] + o1[2]),
        ];
      } else {
        p = [(pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5, (pa[2] + pb[2]) * 0.5];
      }
      const idx = newPos.length;
      newPos.push(p);
      newUv.push([(weldedUv[a][0] + weldedUv[b][0]) * 0.5, (weldedUv[a][1] + weldedUv[b][1]) * 0.5]);
      edgeVert.set(ek, idx);
      return idx;
    };

    const newIdx = [];
    for (const [a, b, c] of tris) {
      const ab = getEdgeVert(a, b);
      const bc = getEdgeVert(b, c);
      const ca = getEdgeVert(c, a);
      newIdx.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }

    mesh.positions = newPos;
    mesh.uvs = newUv;
    mesh.normals = newPos.map(() => [0, 1, 0]);
    mesh.indices = newIdx;
  }

  mesh.recomputeNormals(65);
  return mesh;
}

// Catmull-Rom 3D 样条曲线采样
function sampleCatmullRom(pts, stepsPerSeg = 6) {
  if (pts.length < 2) return pts.map(p => [...p]);
  const out = [];
  const n = pts.length;
  const getP = (i) => pts[clamp(i, 0, n - 1)];

  for (let i = 0; i < n - 1; i++) {
    const p0 = getP(i - 1), p1 = getP(i), p2 = getP(i + 1), p3 = getP(i + 2);
    const steps = i === n - 2 ? stepsPerSeg : stepsPerSeg;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t, t3 = t2 * t;
      const interp = (k) => 0.5 * (
        2 * p1[k] +
        (-p0[k] + p2[k]) * t +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3
      );
      out.push([interp(0), interp(1), interp(2)]);
    }
  }
  out.push([...pts[n - 1]]);
  return out;
}

/**
 * 3D 样条曲线变截面扫掠（采用最小扭转标架 RMF，杜绝管道扭曲打结）
 * @param {Array<[number,number,number]>} controlPoints 3D 路径控制点
 * @param {number|Array<number>} radiusSpec 固定半径，或 [rStart, rEnd]，或每个控制点半径数组
 * @param {number} radialSegs 截面圆分段数（如 12/16）
 * @param {number} pathSubdiv 每段样条细分步数
 */
export function createSweep(MeshClass, controlPoints, radiusSpec = 0.05, radialSegs = 12, pathSubdiv = 6, cap = true) {
  const mesh = new MeshClass();
  if (!controlPoints || controlPoints.length < 2) return mesh;

  const spine = sampleCatmullRom(controlPoints, Math.max(2, Math.round(pathSubdiv)));
  const M = spine.length;
  const seg = Math.max(4, Math.round(radialSegs));

  // 半径插值函数
  const getRadius = (t) => {
    if (typeof radiusSpec === 'number') return radiusSpec;
    if (Array.isArray(radiusSpec)) {
      if (radiusSpec.length === 1) return radiusSpec[0];
      const f = t * (radiusSpec.length - 1);
      const i0 = Math.floor(f), i1 = Math.min(radiusSpec.length - 1, i0 + 1);
      return lerp(radiusSpec[i0], radiusSpec[i1], f - i0);
    }
    return 0.05;
  };

  // 计算每段切线并用最小扭转法向量传递 (Parallel Transport Frame)
  const tangents = new Array(M);
  for (let i = 0; i < M; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(M - 1, i + 1)];
    tangents[i] = norm3(sub3(next, prev));
  }

  const normals = new Array(M);
  const binormals = new Array(M);
  const t0 = tangents[0];
  const ref = Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  normals[0] = norm3(cross3(t0, ref));
  binormals[0] = norm3(cross3(t0, normals[0]));

  for (let i = 1; i < M; i++) {
    const prevT = tangents[i - 1], curT = tangents[i];
    const axis = cross3(prevT, curT);
    const axisLen = len3(axis);
    if (axisLen < 1e-6) {
      normals[i] = [...normals[i - 1]];
    } else {
      const k = scale3(axis, 1 / axisLen);
      const angle = Math.acos(clamp(dot3(prevT, curT), -1, 1));
      const c = Math.cos(angle), s = Math.sin(angle);
      const v = normals[i - 1];
      const kxv = cross3(k, v);
      const kdv = dot3(k, v);
      normals[i] = norm3([
        v[0] * c + kxv[0] * s + k[0] * kdv * (1 - c),
        v[1] * c + kxv[1] * s + k[1] * kdv * (1 - c),
        v[2] * c + kxv[2] * s + k[2] * kdv * (1 - c),
      ]);
    }
    binormals[i] = norm3(cross3(curT, normals[i]));
  }

  // 生成扫掠管壁顶点（确保右手逆时针向外绕序）
  const ringStarts = [];
  for (let i = 0; i < M; i++) {
    const t = i / (M - 1);
    const r = Math.max(0.001, getRadius(t));
    const c = spine[i], N = normals[i], B = binormals[i];
    ringStarts.push(mesh.positions.length);
    for (let j = 0; j <= seg; j++) {
      const u = j / seg;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const dir = [N[0] * ca + B[0] * sa, N[1] * ca + B[1] * sa, N[2] * ca + B[2] * sa];
      mesh.addVertex([c[0] + dir[0] * r, c[1] + dir[1] * r, c[2] + dir[2] * r], norm3(dir), [u, t * 4]);
    }
  }

  for (let i = 0; i < M - 1; i++) {
    const r0 = ringStarts[i], r1 = ringStarts[i + 1];
    for (let j = 0; j < seg; j++) {
      // 朝外绕序：B = T×N，环向 j 递增绕 T 逆时针旋转，(环向, 轴向) 叉积 = B×T = +N（朝外）
      mesh.addQuad(r0 + j, r0 + j + 1, r1 + j + 1, r1 + j);
    }
  }

  if (cap) {
    // 起点与终点封盖
    const sc = mesh.addVertex(spine[0], scale3(tangents[0], -1), [0.5, 0.5]);
    for (let j = 0; j < seg; j++) mesh.addTri(sc, ringStarts[0] + j + 1, ringStarts[0] + j);
    const ec = mesh.addVertex(spine[M - 1], tangents[M - 1], [0.5, 0.5]);
    const lastR = ringStarts[M - 1];
    for (let j = 0; j < seg; j++) mesh.addTri(ec, lastR + j, lastR + j + 1);
    // 封闭体再用有向体积兜底校验一次，保证整体朝外
    mesh.ensureOutward();
  }

  mesh.recomputeNormals(55);
  return mesh;
}

/**
 * 多段真圆角盒（Rounded Box）：通过球面投影细分立方体，在角和棱上拉出真实细腻的圆角高光带
 */
export function createRoundedBox(MeshClass, w = 1, h = 1, d = 1, radius = 0.12, segments = 3) {
  const mesh = new MeshClass();
  const r = clamp(radius, 0.005, Math.min(w, h, d) * 0.48);
  const seg = clamp(Math.round(segments), 1, 6);
  const iw = Math.max(0, w * 0.5 - r);
  const ih = Math.max(0, h * 0.5 - r);
  const id = Math.max(0, d * 0.5 - r);

  // 在立方体 6 个面上建 (2*seg+1) 网格并映射到圆角超曲面，拓扑 100% 闭合且全为四边面！
  const n = seg * 2 + 1;
  const faces = [
    { u: [1, 0, 0],  v: [0, 1, 0],  n: [0, 0, 1] },
    { u: [-1, 0, 0], v: [0, 1, 0],  n: [0, 0, -1] },
    { u: [0, 0, -1], v: [0, 1, 0],  n: [1, 0, 0] },
    { u: [0, 0, 1],  v: [0, 1, 0],  n: [-1, 0, 0] },
    { u: [1, 0, 0],  v: [0, 0, -1], n: [0, 1, 0] },
    { u: [1, 0, 0],  v: [0, 0, 1],  n: [0, -1, 0] },
  ];

  // 非均匀参数分布：把细分点集中在边缘圆角区域，中间平面省面！
  const coords = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * 2 - 1;
    // 在 ±1 附近更密，使圆角无比圆润
    coords.push(Math.sign(t) * Math.pow(Math.abs(t), 0.72));
  }

  for (const f of faces) {
    const start = mesh.positions.length;
    for (let iy = 0; iy <= n; iy++) {
      for (let ix = 0; ix <= n; ix++) {
        const cx = coords[ix], cy = coords[iy];
        // 立方体表面归一化方向向量
        const px = f.n[0] + f.u[0] * cx + f.v[0] * cy;
        const py = f.n[1] + f.u[1] * cx + f.v[1] * cy;
        const pz = f.n[2] + f.u[2] * cx + f.v[2] * cy;
        // 投影到单位球面作为圆角外法线，再叠加内部核心盒偏移
        const dir = norm3([px, py, pz]);
        const pos = [
          Math.sign(px) * Math.min(Math.abs(px), 1) * iw + dir[0] * r,
          Math.sign(py) * Math.min(Math.abs(py), 1) * ih + dir[1] * r,
          Math.sign(pz) * Math.min(Math.abs(pz), 1) * id + dir[2] * r,
        ];
        // 内部核心用阶跃函数精确贴合平直部分
        const coreX = clamp(px * 1.15, -1, 1) * iw;
        const coreY = clamp(py * 1.15, -1, 1) * ih;
        const coreZ = clamp(pz * 1.15, -1, 1) * id;
        const finalPos = [coreX + dir[0] * r, coreY + dir[1] * r, coreZ + dir[2] * r];
        mesh.addVertex(finalPos, dir, [ix / n, iy / n]);
      }
    }
    const stride = n + 1;
    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        const a = start + iy * stride + ix;
        mesh.addQuad(a, a + 1, a + stride + 1, a + stride);
      }
    }
  }
  mesh.recomputeNormals(60);
  return mesh;
}

/**
 * 几何曲率边缘磨损 + 缝隙环境光遮蔽烘焙（无需 GPU，毫秒级算完写入顶点色 COLOR_0）
 * 原理：
 *   - 凸棱角（相邻顶点平均位移指向法线反方向）→ 边缘磨损提亮 (wear > 0)
 *   - 凹缝隙（相邻顶点指向法线正方向）+ 朝下/贴近底部 → 缝隙 AO 压暗 (ao < 1)
 */
export function bakeCurvatureAO(mesh, globalBounds = null, wearStrength = 0.22, aoStrength = 0.34) {
  const vCount = mesh.positions.length;
  if (vCount === 0) return mesh;

  // 按空间位置聚类建立跨接邻接图（穿透硬边拆分）
  const keyOf = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;
  const posGroups = new Map(); // key -> { pos, sumNorm, neighbors: Set<key> }

  for (let i = 0; i < vCount; i++) {
    const p = mesh.positions[i];
    const n = mesh.normals[i] || [0, 1, 0];
    const k = keyOf(p);
    let g = posGroups.get(k);
    if (!g) {
      g = { pos: p, nx: 0, ny: 0, nz: 0, neighbors: new Set() };
      posGroups.set(k, g);
    }
    g.nx += n[0]; g.ny += n[1]; g.nz += n[2];
  }

  for (let t = 0; t < mesh.triangleCount; t++) {
    const k0 = keyOf(mesh.positions[mesh.indices[t * 3]]);
    const k1 = keyOf(mesh.positions[mesh.indices[t * 3 + 1]]);
    const k2 = keyOf(mesh.positions[mesh.indices[t * 3 + 2]]);
    if (k0 !== k1) { posGroups.get(k0).neighbors.add(k1); posGroups.get(k1).neighbors.add(k0); }
    if (k1 !== k2) { posGroups.get(k1).neighbors.add(k2); posGroups.get(k2).neighbors.add(k1); }
    if (k2 !== k0) { posGroups.get(k2).neighbors.add(k0); posGroups.get(k0).neighbors.add(k2); }
  }

  const b = globalBounds || mesh.getBounds();
  const hSpan = Math.max(0.05, b.max[1] - b.min[1]);

  const shades = new Map();
  for (const [k, g] of posGroups.entries()) {
    const avgN = norm3([g.nx, g.ny, g.nz]);
    let curv = 0;
    if (g.neighbors.size > 0) {
      let sumProj = 0;
      for (const nk of g.neighbors) {
        const np = posGroups.get(nk).pos;
        const diff = sub3(np, g.pos);
        const dl = len3(diff);
        if (dl > 1e-6) {
          // diff 指向法线反方向 => 凸棱（curv > 0）；同向 => 凹槽（curv < 0）
          sumProj += -dot3(diff, avgN) / dl;
        }
      }
      curv = sumProj / g.neighbors.size;
    }

    // 高度自然 AO（底部偏暗、顶部受天光照亮）+ 朝下微暗
    const hT = clamp((g.pos[1] - b.min[1]) / hSpan, 0, 1);
    const skyAO = lerp(1 - aoStrength * 0.65, 1.04, Math.pow(hT, 0.7));
    const downAO = 1 - Math.max(0, -avgN[1]) * aoStrength * 0.45;
    const creviceAO = curv < 0 ? clamp(1 + curv * aoStrength * 1.4, 0.55, 1.0) : 1.0;
    const edgeWear = curv > 0.12 ? clamp((curv - 0.12) * wearStrength * 1.8, 0, 0.28) : 0;

    // 打包进顶点 RGB 乘法因子（带微妙冷暖色偏：凹缝偏冷蓝灰，凸棱磨损偏亮金属白）
    const baseShade = clamp(skyAO * downAO * creviceAO, 0.52, 1.08);
    const r = clamp(baseShade + edgeWear * 1.02, 0.45, 1.25);
    const gr = clamp(baseShade + edgeWear * 1.05, 0.45, 1.25);
    const bl = clamp(baseShade * (creviceAO < 0.9 ? 1.04 : 1.0) + edgeWear * 1.12, 0.48, 1.28);
    shades.set(k, [r, gr, bl]);
  }

  mesh.colors = new Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const col = shades.get(keyOf(mesh.positions[i])) || [1, 1, 1];
    mesh.colors[i] = [col[0], col[1], col[2]];
  }
  return mesh;
}
