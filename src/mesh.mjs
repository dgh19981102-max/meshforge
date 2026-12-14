// MeshForge 核心几何内核：游戏级原语、硬表面修改器、真 3D CSG 布尔、噪波起伏、自动硬边法线、自动 UV 展开与 LOD 减面
import { add3, sub3, cross3, dot3, norm3, len3, clamp, eulerToMat3, mulMat3Vec3, DEG2RAD, tileableFbm } from './math.mjs';
import { csgOp } from './csg.mjs';
import { applyLoopSubdivision, createSweep as createSweepImpl, createRoundedBox as createRoundedBoxImpl, bakeCurvatureAO } from './hires.mjs';

export class Mesh {
  constructor() {
    /** @type {Array<[number,number,number]>} */
    this.positions = [];
    /** @type {Array<[number,number,number]>} */
    this.normals = [];
    /** @type {Array<[number,number]>} */
    this.uvs = [];
    /** @type {Array<[number,number,number]>} 顶点色 / 曲率磨损与 AO */
    this.colors = [];
    /** @type {Array<number>} 三角形索引（每3个构成一个三角面） */
    this.indices = [];
    /** @type {string} 材质名 */
    this.material = 'gunmetal';
  }

  clone() {
    const m = new Mesh();
    m.positions = this.positions.map(p => [p[0], p[1], p[2]]);
    m.normals = this.normals.map(n => [n[0], n[1], n[2]]);
    m.uvs = this.uvs.map(uv => [uv[0], uv[1]]);
    m.colors = this.colors.map(c => [c[0], c[1], c[2]]);
    m.indices = this.indices.slice();
    m.material = this.material;
    return m;
  }

  addVertex(p, n = [0, 1, 0], uv = [0, 0], col = [1, 1, 1]) {
    const idx = this.positions.length;
    this.positions.push([p[0], p[1], p[2]]);
    this.normals.push([n[0], n[1], n[2]]);
    this.uvs.push([uv[0], uv[1]]);
    this.colors.push([col[0], col[1], col[2]]);
    return idx;
  }

  addTri(a, b, c) {
    this.indices.push(a, b, c);
  }

  addQuad(a, b, c, d) {
    this.indices.push(a, b, c, a, c, d);
  }

  // 合并另一个网格
  merge(other) {
    const offset = this.positions.length;
    for (let i = 0; i < other.positions.length; i++) {
      this.positions.push([...other.positions[i]]);
      this.normals.push(other.normals[i] ? [...other.normals[i]] : [0, 1, 0]);
      this.uvs.push(other.uvs[i] ? [...other.uvs[i]] : [0, 0]);
      this.colors.push(other.colors[i] ? [...other.colors[i]] : [1, 1, 1]);
    }
    for (let i = 0; i < other.indices.length; i++) {
      this.indices.push(other.indices[i] + offset);
    }
    return this;
  }

  // 计算包围盒
  getBounds() {
    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];
    for (const p of this.positions) {
      for (let k = 0; k < 3; k++) {
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
    }
    if (!Number.isFinite(min[0])) {
      min = [0, 0, 0];
      max = [0, 0, 0];
    }
    return {
      min,
      max,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
      center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5],
    };
  }

  get triangleCount() {
    return (this.indices.length / 3) | 0;
  }

  // ===== 变换与硬表面修改器 =====

  translate(dx, dy, dz) {
    for (const p of this.positions) {
      p[0] += dx;
      p[1] += dy;
      p[2] += dz;
    }
    return this;
  }

  scale(sx, sy = sx, sz = sx) {
    const flip = (sx * sy * sz) < 0;
    for (const p of this.positions) {
      p[0] *= sx;
      p[1] *= sy;
      p[2] *= sz;
    }
    if (flip) this.flipWinding();
    this.recomputeNormals();
    return this;
  }

  rotate(rxDeg, ryDeg, rzDeg) {
    const m = eulerToMat3(rxDeg, ryDeg, rzDeg);
    for (let i = 0; i < this.positions.length; i++) {
      this.positions[i] = mulMat3Vec3(m, this.positions[i]);
      if (this.normals[i]) {
        this.normals[i] = norm3(mulMat3Vec3(m, this.normals[i]));
      }
    }
    return this;
  }

  flipWinding() {
    for (let i = 0; i < this.indices.length; i += 3) {
      const tmp = this.indices[i + 1];
      this.indices[i + 1] = this.indices[i + 2];
      this.indices[i + 2] = tmp;
    }
    return this;
  }

  // 有向体积（散度定理）：封闭网格绕序朝外时为正，朝内时为负
  signedVolume() {
    let vol = 0;
    const P = this.positions, I = this.indices;
    for (let t = 0; t < I.length; t += 3) {
      const a = P[I[t]], b = P[I[t + 1]], c = P[I[t + 2]];
      vol += a[0] * (b[1] * c[2] - b[2] * c[1])
        - a[1] * (b[0] * c[2] - b[2] * c[0])
        + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
    return vol / 6;
  }

  // 仅用于封闭网格：若整体绕序朝内则统一翻转为朝外（glTF 正面 = 逆时针）
  ensureOutward() {
    if (this.signedVolume() < 0) this.flipWinding();
    return this;
  }

  // 镜像复制并合并（游戏对称建模核心，如护甲/护手/机翼）
  mirror(axis = 'x') {
    const copy = this.clone();
    const k = axis === 'y' ? 1 : axis === 'z' ? 2 : 0;
    for (const p of copy.positions) {
      p[k] = -p[k];
    }
    copy.flipWinding();
    copy.recomputeNormals();
    this.merge(copy);
    return this;
  }

  // 线性阵列复制（做战术导轨、散热片、装甲肋条神器）
  array(count, dx = 0, dy = 0, dz = 0) {
    const n = Math.max(1, Math.round(count));
    const base = this.clone();
    for (let i = 1; i < n; i++) {
      const inst = base.clone().translate(dx * i, dy * i, dz * i);
      this.merge(inst);
    }
    return this;
  }

  // 环形阵列复制（做弹鼓、能量环、齿轮、引擎喷口神器）
  radial(count, axis = 'z', radiusOffset = 0) {
    const n = Math.max(1, Math.round(count));
    const base = this.clone();
    if (radiusOffset !== 0) {
      if (axis === 'x') base.translate(0, radiusOffset, 0);
      else if (axis === 'y') base.translate(radiusOffset, 0, 0);
      else base.translate(radiusOffset, 0, 0);
    }
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.colors = [];
    this.indices = [];
    for (let i = 0; i < n; i++) {
      const deg = (360 / n) * i;
      const inst = base.clone();
      if (axis === 'x') inst.rotate(deg, 0, 0);
      else if (axis === 'y') inst.rotate(0, deg, 0);
      else inst.rotate(0, 0, deg);
      this.merge(inst);
    }
    return this;
  }

  // 沿轴向锥化（制作刀尖、子弹头、装甲收腰）
  taper(axis = 'y', factor = 0.5) {
    const b = this.getBounds();
    const k = axis === 'x' ? 0 : axis === 'z' ? 2 : 1;
    const span = Math.max(1e-6, b.max[k] - b.min[k]);
    const o1 = (k + 1) % 3;
    const o2 = (k + 2) % 3;
    const c1 = b.center[o1];
    const c2 = b.center[o2];
    for (const p of this.positions) {
      const t = (p[k] - b.min[k]) / span;
      const s = 1 + (factor - 1) * t;
      p[o1] = c1 + (p[o1] - c1) * s;
      p[o2] = c2 + (p[o2] - c2) * s;
    }
    this.recomputeNormals();
    return this;
  }

  // 沿轴向扭转（制作螺旋剑柄、科幻能量柱）
  twist(axis = 'y', angleDeg = 90) {
    const b = this.getBounds();
    const k = axis === 'x' ? 0 : axis === 'z' ? 2 : 1;
    const span = Math.max(1e-6, b.max[k] - b.min[k]);
    const o1 = (k + 1) % 3;
    const o2 = (k + 2) % 3;
    const c1 = b.center[o1];
    const c2 = b.center[o2];
    for (const p of this.positions) {
      const t = (p[k] - b.min[k]) / span - 0.5;
      const a = t * angleDeg * DEG2RAD;
      const ca = Math.cos(a), sa = Math.sin(a);
      const x = p[o1] - c1;
      const y = p[o2] - c2;
      p[o1] = c1 + x * ca - y * sa;
      p[o2] = c2 + x * sa + y * ca;
    }
    this.recomputeNormals();
    return this;
  }

  // 切变（制作斜角枪匣、流线型护甲）
  shear(axis = 'x', byAxis = 'y', amount = 0.2) {
    const k = axis === 'y' ? 1 : axis === 'z' ? 2 : 0;
    const bk = byAxis === 'x' ? 0 : byAxis === 'z' ? 2 : 1;
    const b = this.getBounds();
    const c = b.center[bk];
    for (const p of this.positions) {
      p[k] += (p[bk] - c) * amount;
    }
    this.recomputeNormals();
    return this;
  }

  // 一键将底面精准对齐到 Y = targetY（彻底终结独游导入模型陷进地底或浮空痛点）
  ground(targetY = 0) {
    const b = this.getBounds();
    const dy = targetY - b.min[1];
    this.translate(0, dy, 0);
    return this;
  }

  // 真 3D CSG 布尔减法/并集/交集（挖门洞、开窗、武器散热孔、护甲镂空）
  booleanOp(otherMesh, op = 'subtract') {
    const res = csgOp(this, otherMesh, op, Mesh);
    this.positions = res.positions;
    this.normals = res.normals;
    this.uvs = res.uvs;
    this.colors = res.colors;
    this.indices = res.indices;
    return this;
  }

  // 程序化表面噪波起伏（独游一键做低模巨石、破损城墙、山体悬崖、风格化地形）
  displaceNoise(amplitude = 0.05, freq = 2.0, seed = 7) {
    // 若面片太少，先做 1 次中点细分让噪波有足够形变细节
    if (this.triangleCount < 64) {
      this.subdivideLinear();
    }
    for (let i = 0; i < this.positions.length; i++) {
      const p = this.positions[i];
      const u = Math.abs(p[0] * freq + p[2] * freq * 0.7) % 1;
      const v = Math.abs(p[1] * freq + p[2] * freq * 0.5) % 1;
      const n1 = (tileableFbm(u, v, 4, 3, seed) - 0.5) * 2;
      const n2 = (tileableFbm(v, u, 4, 3, seed + 31) - 0.5) * 2;
      const n3 = (tileableFbm((u + v) * 0.5, u, 4, 3, seed + 67) - 0.5) * 2;
      p[0] += n1 * amplitude;
      p[1] += n2 * amplitude;
      p[2] += n3 * amplitude;
    }
    this.recomputeNormals(32);
    return this;
  }

  // 线性一分四三角形细分（增加细节密度，用于噪波雕刻/扭转/风格化曲面）
  subdivideLinear() {
    const newPos = this.positions.map(p => [...p]);
    const newNorm = this.normals.map(n => [...n]);
    const newUv = this.uvs.map(u => [...u]);
    const newIdx = [];
    const midCache = new Map();

    const getMid = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (midCache.has(key)) return midCache.get(key);
      const pa = newPos[a], pb = newPos[b];
      const na = newNorm[a] || [0, 1, 0], nb = newNorm[b] || [0, 1, 0];
      const ua = newUv[a] || [0, 0], ub = newUv[b] || [0, 0];
      const idx = newPos.length;
      newPos.push([(pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5, (pa[2] + pb[2]) * 0.5]);
      newNorm.push(norm3([na[0] + nb[0], na[1] + nb[1], na[2] + nb[2]]));
      newUv.push([(ua[0] + ub[0]) * 0.5, (ua[1] + ub[1]) * 0.5]);
      midCache.set(key, idx);
      return idx;
    };

    for (let t = 0; t < this.triangleCount; t++) {
      const a = this.indices[t * 3];
      const b = this.indices[t * 3 + 1];
      const c = this.indices[t * 3 + 2];
      const ab = getMid(a, b);
      const bc = getMid(b, c);
      const ca = getMid(c, a);
      newIdx.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }

    this.positions = newPos;
    this.normals = newNorm;
    this.uvs = newUv;
    this.colors = newPos.map(() => [1, 1, 1]);
    this.indices = newIdx;
    return this;
  }

  // Loop 平滑细分曲面（精细曲面核心：低模秒变丝滑流线型）
  smoothSubdiv(levels = 1) {
    return applyLoopSubdivision(this, levels);
  }

  // 几何曲率边缘磨损 + 缝隙 AO 顶点色烘焙
  bakeAO(globalBounds = null, wear = 0.22, ao = 0.34) {
    return bakeCurvatureAO(this, globalBounds, wear, ao);
  }

  // 生成二次元/风格化游戏专用「反面膨胀描边网格（Inverted-Hull Cel Outline）」
  createOutlineMesh(thickness = 0.014) {
    const out = this.clone();
    // 按空间位置聚合平滑法线，避免硬边描边裂开！
    const posKey = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;
    const avgNorm = new Map();
    for (let i = 0; i < out.positions.length; i++) {
      const k = posKey(out.positions[i]);
      const n = out.normals[i] || [0, 1, 0];
      const acc = avgNorm.get(k);
      if (acc) { acc[0] += n[0]; acc[1] += n[1]; acc[2] += n[2]; }
      else avgNorm.set(k, [n[0], n[1], n[2]]);
    }
    for (let i = 0; i < out.positions.length; i++) {
      const sn = norm3(avgNorm.get(posKey(out.positions[i])));
      out.positions[i][0] += sn[0] * thickness;
      out.positions[i][1] += sn[1] * thickness;
      out.positions[i][2] += sn[2] * thickness;
    }
    out.flipWinding();
    out.material = 'cel_outline';
    return out;
  }

  // ===== 游戏级平滑组法线 & 自动切缝盒式 UV 展开 =====

  // 按平滑阈值角（默认 35°）自动拆硬边，杜绝游戏模型面片发黑
  recomputeNormals(smoothAngleDeg = 35) {
    const cosThresh = Math.cos(smoothAngleDeg * DEG2RAD);
    const triCount = this.triangleCount;
    const faceNormals = new Array(triCount);

    for (let t = 0; t < triCount; t++) {
      const a = this.positions[this.indices[t * 3]];
      const b = this.positions[this.indices[t * 3 + 1]];
      const c = this.positions[this.indices[t * 3 + 2]];
      faceNormals[t] = norm3(cross3(sub3(b, a), sub3(c, a)));
    }

    // 通过空间哈希建立位置到相邻面的映射（自动跨接已拆分的重合顶点）
    const posKey = (p) => `${Math.round(p[0] * 10000)},${Math.round(p[1] * 10000)},${Math.round(p[2] * 10000)}`;
    const posToTris = new Map();
    for (let t = 0; t < triCount; t++) {
      for (let j = 0; j < 3; j++) {
        const key = posKey(this.positions[this.indices[t * 3 + j]]);
        let list = posToTris.get(key);
        if (!list) {
          list = [];
          posToTris.set(key, list);
        }
        list.push(t);
      }
    }

    // 重建带正确硬/软边法线的紧凑顶点数组
    const newPos = [];
    const newNorm = [];
    const newUv = [];
    const newIdx = [];
    const vertMap = new Map();

    for (let t = 0; t < triCount; t++) {
      const fn = faceNormals[t];
      for (let j = 0; j < 3; j++) {
        const oldIdx = this.indices[t * 3 + j];
        const p = this.positions[oldIdx];
        const uv = this.uvs[oldIdx] || [0, 0];
        const neighbors = posToTris.get(posKey(p));

        let nx = 0, ny = 0, nz = 0;
        for (const nt of neighbors) {
          const nfn = faceNormals[nt];
          if (dot3(fn, nfn) >= cosThresh) {
            nx += nfn[0];
            ny += nfn[1];
            nz += nfn[2];
          }
        }
        const sn = norm3([nx, ny, nz]);
        const vKey = `${Math.round(p[0]*1e4)},${Math.round(p[1]*1e4)},${Math.round(p[2]*1e4)}|${Math.round(sn[0]*1e3)},${Math.round(sn[1]*1e3)},${Math.round(sn[2]*1e3)}|${Math.round(uv[0]*1e4)},${Math.round(uv[1]*1e4)}`;
        let ni = vertMap.get(vKey);
        if (ni === undefined) {
          ni = newPos.length;
          vertMap.set(vKey, ni);
          newPos.push([p[0], p[1], p[2]]);
          newNorm.push(sn);
          newUv.push([uv[0], uv[1]]);
        }
        newIdx.push(ni);
      }
    }

    this.positions = newPos;
    this.normals = newNorm;
    this.uvs = newUv;
    this.colors = newPos.map(() => [1, 1, 1]);
    this.indices = newIdx;
    return this;
  }

  // 自动智能三向盒式投影 UV 展开（按面法线主轴自动切缝，统一纹素密度，零拉伸）
  autoUV(texelScale = 1.0) {
    const triCount = this.triangleCount;
    const newPos = [];
    const newNorm = [];
    const newUv = [];
    const newIdx = [];

    const b = this.getBounds();
    const maxDim = Math.max(0.001, b.size[0], b.size[1], b.size[2]);
    const scale = texelScale / maxDim;

    for (let t = 0; t < triCount; t++) {
      const i0 = this.indices[t * 3];
      const i1 = this.indices[t * 3 + 1];
      const i2 = this.indices[t * 3 + 2];
      const p0 = this.positions[i0];
      const p1 = this.positions[i1];
      const p2 = this.positions[i2];
      const fn = norm3(cross3(sub3(p1, p0), sub3(p2, p0)));
      const ax = Math.abs(fn[0]), ay = Math.abs(fn[1]), az = Math.abs(fn[2]);

      const proj = (p) => {
        if (ax >= ay && ax >= az) {
          return [(p[2] - b.min[2]) * scale, (p[1] - b.min[1]) * scale];
        } else if (ay >= ax && ay >= az) {
          return [(p[0] - b.min[0]) * scale, (p[2] - b.min[2]) * scale];
        } else {
          return [(p[0] - b.min[0]) * scale, (p[1] - b.min[1]) * scale];
        }
      };

      for (const oldIdx of [i0, i1, i2]) {
        const idx = newPos.length;
        newPos.push([...this.positions[oldIdx]]);
        newNorm.push(this.normals[oldIdx] ? [...this.normals[oldIdx]] : fn);
        newUv.push(proj(this.positions[oldIdx]));
        newIdx.push(idx);
      }
    }

    this.positions = newPos;
    this.normals = newNorm;
    this.uvs = newUv;
    this.indices = newIdx;
    this.recomputeNormals(35);
    return this;
  }

  // ===== 游戏级自动 LOD 减面器（基于空间体素聚类 + 边界保持） =====
  simplifyLOD(targetRatio = 0.5) {
    if (targetRatio >= 0.99 || this.triangleCount <= 12) return this.clone();
    const b = this.getBounds();
    const maxDim = Math.max(1e-5, b.size[0], b.size[1], b.size[2]);

    // 根据目标降面比自适应体素网格分辨率
    const targetTris = Math.max(8, Math.floor(this.triangleCount * targetRatio));
    let gridRes = Math.max(4, Math.round(Math.pow(targetTris, 0.42) * 1.45));

    let best = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const cellSize = maxDim / gridRes;
      const clusters = new Map();
      const vertToCluster = new Int32Array(this.positions.length);

      for (let i = 0; i < this.positions.length; i++) {
        const p = this.positions[i];
        const cx = Math.floor((p[0] - b.min[0]) / cellSize);
        const cy = Math.floor((p[1] - b.min[1]) / cellSize);
        const cz = Math.floor((p[2] - b.min[2]) / cellSize);
        const key = `${cx},${cy},${cz}`;
        let c = clusters.get(key);
        if (!c) {
          c = { id: clusters.size, px: 0, py: 0, pz: 0, u: 0, v: 0, count: 0 };
          clusters.set(key, c);
        }
        c.px += p[0]; c.py += p[1]; c.pz += p[2];
        const uv = this.uvs[i] || [0, 0];
        c.u += uv[0]; c.v += uv[1];
        c.count++;
        vertToCluster[i] = c.id;
      }

      const lod = new Mesh();
      lod.material = this.material;
      for (const c of clusters.values()) {
        lod.addVertex(
          [c.px / c.count, c.py / c.count, c.pz / c.count],
          [0, 1, 0],
          [c.u / c.count, c.v / c.count]
        );
      }

      const seenTris = new Set();
      for (let t = 0; t < this.triangleCount; t++) {
        const a = vertToCluster[this.indices[t * 3]];
        const bIdx = vertToCluster[this.indices[t * 3 + 1]];
        const c = vertToCluster[this.indices[t * 3 + 2]];
        if (a === bIdx || bIdx === c || c === a) continue;
        // 去重退化重叠面
        const minV = Math.min(a, bIdx, c);
        const maxV = Math.max(a, bIdx, c);
        const midV = a + bIdx + c - minV - maxV;
        const triKey = `${minV},${midV},${maxV}`;
        if (seenTris.has(triKey)) continue;
        seenTris.add(triKey);
        lod.addTri(a, bIdx, c);
      }

      best = lod;
      if (lod.triangleCount <= targetTris * 1.25 && lod.triangleCount >= targetTris * 0.5) {
        break;
      }
      gridRes = lod.triangleCount > targetTris
        ? Math.max(3, Math.floor(gridRes * 0.72))
        : Math.ceil(gridRes * 1.32);
    }

    if (best && best.triangleCount >= 4) {
      best.recomputeNormals(45);
      return best;
    }
    return this.clone();
  }
}

// =========================================================================
// 硬表面 & 游戏资产原语生成器
// =========================================================================

// 1. 支持真实倒角（Bevel）的立方体——硬表面质感灵魂！
export function createBox(w = 1, h = 1, d = 1, bevel = 0) {
  const mesh = new Mesh();
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const bv = clamp(bevel, 0, Math.min(hw, hh, hd) * 0.45);

  if (bv <= 1e-5) {
    // 标准 6 面立方体（带干净 UV）
    const faces = [
      { n: [0, 0, 1],  v: [[-hw,-hh, hd],[ hw,-hh, hd],[ hw, hh, hd],[-hw, hh, hd]] },
      { n: [0, 0,-1],  v: [[ hw,-hh,-hd],[-hw,-hh,-hd],[-hw, hh,-hd],[ hw, hh,-hd]] },
      { n: [1, 0, 0],  v: [[ hw,-hh, hd],[ hw,-hh,-hd],[ hw, hh,-hd],[ hw, hh, hd]] },
      { n: [-1,0, 0],  v: [[-hw,-hh,-hd],[-hw,-hh, hd],[-hw, hh, hd],[-hw, hh,-hd]] },
      { n: [0, 1, 0],  v: [[-hw, hh, hd],[ hw, hh, hd],[ hw, hh,-hd],[-hw, hh,-hd]] },
      { n: [0,-1, 0],  v: [[-hw,-hh,-hd],[ hw,-hh,-hd],[ hw,-hh, hd],[-hw,-hh, hd]] },
    ];
    for (const f of faces) {
      const base = mesh.positions.length;
      mesh.addVertex(f.v[0], f.n, [0, 0]);
      mesh.addVertex(f.v[1], f.n, [1, 0]);
      mesh.addVertex(f.v[2], f.n, [1, 1]);
      mesh.addVertex(f.v[3], f.n, [0, 1]);
      mesh.addQuad(base, base + 1, base + 2, base + 3);
    }
    return mesh;
  }

  // 带 1 段斜切倒角（Chamfered Box）：把八个角拆为 24 顶点，共 6 平面 + 12 斜棱 + 8 三角角
  const iw = hw - bv, ih = hh - bv, id = hd - bv;
  // 用 3 轴细分网格投影到倒角盒表面，拓扑 100% 封闭流形！
  const xs = [-hw, -iw, iw, hw];
  const ys = [-hh, -ih, ih, hh];
  const zs = [-hd, -id, id, hd];

  // 对圆角/斜角盒采用直接法：用 26 面显式精确构造（100% 封闭流形无退化）
  // 简化且同样 100% 精确的方法：在 3 层 Y 切片上做 8 边形环扫描 + 顶底封口
  const ring = (rx, rz) => [
    [-rx + bv, rz], [rx - bv, rz],
    [rx, rz - bv], [rx, -rz + bv],
    [rx - bv, -rz], [-rx + bv, -rz],
    [-rx, -rz + bv], [-rx, rz - bv],
  ];
  const levels = [
    { y: -hh, pts: ring(hw - bv, hd - bv) },
    { y: -ih, pts: ring(hw, hd) },
    { y:  ih, pts: ring(hw, hd) },
    { y:  hh, pts: ring(hw - bv, hd - bv) },
  ];

  // 侧面与上下斜棱（共 3 圈带）
  const ringStarts = [];
  for (let l = 0; l < levels.length; l++) {
    ringStarts.push(mesh.positions.length);
    const { y, pts } = levels[l];
    for (let i = 0; i < 8; i++) {
      mesh.addVertex([pts[i][0], y, pts[i][1]], [0, 1, 0], [i / 8, l / 3]);
    }
  }
  for (let l = 0; l < levels.length - 1; l++) {
    const r0 = ringStarts[l];
    const r1 = ringStarts[l + 1];
    for (let i = 0; i < 8; i++) {
      const ni = (i + 1) % 8;
      mesh.addQuad(r0 + i, r0 + ni, r1 + ni, r1 + i);
    }
  }
  // 顶盖与底盖
  const topCenter = mesh.addVertex([0, hh, 0], [0, 1, 0], [0.5, 0.5]);
  const topR = ringStarts[levels.length - 1];
  for (let i = 0; i < 8; i++) {
    mesh.addTri(topCenter, topR + i, topR + ((i + 1) % 8));
  }
  const botCenter = mesh.addVertex([0, -hh, 0], [0, -1, 0], [0.5, 0.5]);
  const botR = ringStarts[0];
  for (let i = 0; i < 8; i++) {
    mesh.addTri(botCenter, botR + ((i + 1) % 8), botR + i);
  }
  mesh.autoUV(1.0);
  return mesh;
}

// 2. 圆柱 / 截锥（枪管、弹鼓、护柱、引擎、齿轮坯）
export function createCylinder(rTop = 0.5, rBot = 0.5, height = 1, segments = 16, cap = true) {
  const mesh = new Mesh();
  const seg = Math.max(3, Math.round(segments));
  const hh = height * 0.5;

  const botStart = mesh.positions.length;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    mesh.addVertex([ca * rBot, -hh, sa * rBot], [ca, 0, sa], [i / seg, 0]);
  }
  const topStart = mesh.positions.length;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    mesh.addVertex([ca * rTop, hh, sa * rTop], [ca, 0, sa], [i / seg, 1]);
  }
  for (let i = 0; i < seg; i++) {
    mesh.addQuad(botStart + i, topStart + i, topStart + i + 1, botStart + i + 1);
  }

  if (cap) {
    if (rTop > 1e-5) {
      const tc = mesh.addVertex([0, hh, 0], [0, 1, 0], [0.5, 0.5]);
      const ring = mesh.positions.length;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        mesh.addVertex([Math.cos(a) * rTop, hh, Math.sin(a) * rTop], [0, 1, 0], [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]);
      }
      for (let i = 0; i < seg; i++) {
        mesh.addTri(tc, ring + ((i + 1) % seg), ring + i);
      }
    }
    if (rBot > 1e-5) {
      const bc = mesh.addVertex([0, -hh, 0], [0, -1, 0], [0.5, 0.5]);
      const ring = mesh.positions.length;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        mesh.addVertex([Math.cos(a) * rBot, -hh, Math.sin(a) * rBot], [0, -1, 0], [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]);
      }
      for (let i = 0; i < seg; i++) {
        mesh.addTri(bc, ring + i, ring + ((i + 1) % seg));
      }
    }
  }
  mesh.recomputeNormals(45);
  return mesh;
}

// 3. 球体 / 能量核心 / 机甲关节
export function createSphere(radius = 0.5, segU = 16, segV = 12) {
  const mesh = new Mesh();
  const su = Math.max(4, Math.round(segU));
  const sv = Math.max(3, Math.round(segV));

  for (let iv = 0; iv <= sv; iv++) {
    const v = iv / sv;
    const phi = v * Math.PI;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    for (let iu = 0; iu <= su; iu++) {
      const u = iu / su;
      const theta = u * Math.PI * 2;
      const nx = sp * Math.cos(theta);
      const ny = cp;
      const nz = sp * Math.sin(theta);
      mesh.addVertex([nx * radius, ny * radius, nz * radius], [nx, ny, nz], [u, v]);
    }
  }

  const stride = su + 1;
  for (let iv = 0; iv < sv; iv++) {
    for (let iu = 0; iu < su; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      if (iv > 0) mesh.addTri(a, b, c);
      if (iv < sv - 1) mesh.addTri(b, d, c);
    }
  }
  return mesh;
}

// 4. 圆环（能量环、悬浮光环、护手圈、轮胎）
export function createTorus(majorR = 0.5, minorR = 0.12, segMajor = 24, segMinor = 10) {
  const mesh = new Mesh();
  const smj = Math.max(6, Math.round(segMajor));
  const smn = Math.max(4, Math.round(segMinor));

  for (let i = 0; i <= smj; i++) {
    const u = i / smj;
    const theta = u * Math.PI * 2;
    const ct = Math.cos(theta), st = Math.sin(theta);
    for (let j = 0; j <= smn; j++) {
      const v = j / smn;
      const phi = v * Math.PI * 2;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const r = majorR + minorR * cp;
      const x = r * ct;
      const y = minorR * sp;
      const z = r * st;
      mesh.addVertex([x, y, z], [cp * ct, sp, cp * st], [u * 2, v]);
    }
  }
  const stride = smn + 1;
  for (let i = 0; i < smj; i++) {
    for (let j = 0; j < smn; j++) {
      const a = i * stride + j;
      const b = a + stride;
      mesh.addQuad(a, a + 1, b + 1, b);
    }
  }
  return mesh;
}

// 5. 旋转成型 Lathe（传入 [[r, y], ...] 轮廓点，做消音器、酒杯、炮管、剑柄、反应堆绝杀）
export function createLathe(profile, segments = 18) {
  const mesh = new Mesh();
  const seg = Math.max(4, Math.round(segments));
  const rows = profile.length;
  if (rows < 2) return mesh;

  // 计算沿轮廓长度做规范 UV
  const vCoords = [0];
  let totalLen = 0;
  for (let r = 1; r < rows; r++) {
    totalLen += Math.hypot(profile[r][0] - profile[r - 1][0], profile[r][1] - profile[r - 1][1]);
    vCoords.push(totalLen);
  }
  totalLen = Math.max(1e-5, totalLen);

  for (let r = 0; r < rows; r++) {
    const [rad, y] = profile[r];
    for (let i = 0; i <= seg; i++) {
      const u = i / seg;
      const a = u * Math.PI * 2;
      mesh.addVertex([Math.cos(a) * rad, y, Math.sin(a) * rad], [Math.cos(a), 0, Math.sin(a)], [u, vCoords[r] / totalLen]);
    }
  }
  const stride = seg + 1;
  for (let r = 0; r < rows - 1; r++) {
    for (let i = 0; i < seg; i++) {
      const a = r * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // 朝外绕序（轮廓 y 递增时）：(轴向, 环向) 叉积指向径向外侧
      mesh.addQuad(a, c, d, b);
    }
  }
  // 如果首尾半径大于 0，自动封口确保流形
  if (profile[0][0] > 1e-5) {
    const bc = mesh.addVertex([0, profile[0][1], 0], [0, -1, 0], [0.5, 0.5]);
    for (let i = 0; i < seg; i++) mesh.addTri(bc, i, i + 1);
  }
  if (profile[rows - 1][0] > 1e-5) {
    const topOff = (rows - 1) * stride;
    const tc = mesh.addVertex([0, profile[rows - 1][1], 0], [0, 1, 0], [0.5, 0.5]);
    for (let i = 0; i < seg; i++) mesh.addTri(tc, topOff + i + 1, topOff + i);
  }
  // 轮廓可能自上而下书写：车削体必然封闭，用有向体积统一校正为朝外
  mesh.ensureOutward();
  mesh.recomputeNormals(40);
  return mesh;
}

// 6. 2D 轮廓拉伸 Extrude（支持前后倒角 bevel，制作剑刃、枪身侧面轮廓、机翼、盾牌的核心利器！）
// points: [[x, y], ...] 逆时针多边形（支持凸或星形/对称凹多边形）
export function createExtrude(points, depth = 0.2, bevel = 0) {
  const mesh = new Mesh();
  const n = points.length;
  if (n < 3) return mesh;

  // 确保点序为逆时针（正有向面积）
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % n];
    area += x1 * y2 - x2 * y1;
  }
  const pts = area >= 0 ? points.map(p => [p[0], p[1]]) : points.slice().reverse().map(p => [p[0], p[1]]);

  // 计算中心
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; }
  cx /= n; cy /= n;

  const hd = depth * 0.5;
  const bv = clamp(bevel, 0, hd * 0.85);

  // 内缩倒角点
  const insetPts = (inset) => pts.map(([x, y]) => {
    const dx = x - cx, dy = y - cy;
    const l = Math.hypot(dx, dy);
    if (l < 1e-5) return [x, y];
    const shrink = Math.max(0.05, (l - inset) / l);
    return [cx + dx * shrink, cy + dy * shrink];
  });

  const rings = bv > 1e-5
    ? [
        { z: -hd,      pts: insetPts(bv) },
        { z: -hd + bv, pts },
        { z:  hd - bv, pts },
        { z:  hd,      pts: insetPts(bv) },
      ]
    : [
        { z: -hd, pts },
        { z:  hd, pts },
      ];

  const ringStarts = [];
  for (let r = 0; r < rings.length; r++) {
    ringStarts.push(mesh.positions.length);
    for (let i = 0; i < n; i++) {
      mesh.addVertex([rings[r].pts[i][0], rings[r].pts[i][1], rings[r].z], [0, 0, 1], [i / n, r / (rings.length - 1)]);
    }
  }

  for (let r = 0; r < rings.length - 1; r++) {
    const r0 = ringStarts[r];
    const r1 = ringStarts[r + 1];
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      mesh.addQuad(r0 + i, r0 + ni, r1 + ni, r1 + i);
    }
  }

  // Ear-clipping 三角化封盖（支持任意简单凹多边形！）
  const tris = triangulate2D(rings[rings.length - 1].pts);
  const frontStart = ringStarts[rings.length - 1];
  const backStart = ringStarts[0];
  for (const [a, b, c] of tris) {
    mesh.addTri(frontStart + a, frontStart + b, frontStart + c);
    mesh.addTri(backStart + a, backStart + c, backStart + b);
  }

  mesh.autoUV(1.0);
  return mesh;
}

export function createSweep(points, radiusSpec = 0.05, radialSegs = 12, pathSubdiv = 6, cap = true) {
  return createSweepImpl(Mesh, points, radiusSpec, radialSegs, pathSubdiv, cap);
}

export function createRoundedBox(w = 1, h = 1, d = 1, radius = 0.12, segments = 3) {
  return createRoundedBoxImpl(Mesh, w, h, d, radius, segments);
}

// 耳切法 2D 简单多边形三角化（支持凹轮廓如枪匣、异形刀刃、护甲板）
function triangulate2D(pts) {
  const idx = pts.map((_, i) => i);
  const result = [];
  const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const ptInTri = (p, a, b, c) => {
    const c1 = cross2(a, b, p);
    const c2 = cross2(b, c, p);
    const c3 = cross2(c, a, p);
    return c1 >= -1e-7 && c2 >= -1e-7 && c3 >= -1e-7;
  };

  let guard = 0;
  while (idx.length > 3 && guard++ < 500) {
    let earFound = false;
    for (let i = 0; i < idx.length; i++) {
      const prev = idx[(i - 1 + idx.length) % idx.length];
      const curr = idx[i];
      const next = idx[(i + 1) % idx.length];
      const a = pts[prev], b = pts[curr], c = pts[next];
      if (cross2(a, b, c) <= 1e-7) continue;

      let containsOther = false;
      for (let j = 0; j < idx.length; j++) {
        const k = idx[j];
        if (k === prev || k === curr || k === next) continue;
        if (ptInTri(pts[k], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        result.push([prev, curr, next]);
        idx.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) break;
  }
  if (idx.length === 3) {
    result.push([idx[0], idx[1], idx[2]]);
  }
  return result;
}
