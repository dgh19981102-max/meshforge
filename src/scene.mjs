// MeshForge 场景层级工具：刚体节点（骨骼 / 部件）静止姿态世界变换、动画片段循环规划、四元数运算
// 让 DSL 包围盒、四视图、Studio、GLB 导出共用同一套坐标语义：
//   - bone.pos / bone.rot  ：相对父骨骼（或资产根）的局部变换
//   - part.pivot           ：相对父节点（骨骼或部件）的局部平移，网格顶点位于 pivot 局部空间
//   - socket.pos / rot     ：相对 parent（骨骼或部件）的局部坐标；无 parent 时为资产根空间
import { add3, eulerToMat3, mulMat3Vec3, eulerToQuat } from './math.mjs';

const IDENT_R = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function mulMat3(a, b) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return o;
}

/**
 * 构建静止姿态下的层级世界变换查询器
 * @returns {{ get(name): {R:number[], t:number[]}, apply(name, p): number[] }}
 */
export function buildRestTransforms(asset) {
  const bones = new Map((asset.bones || []).map(b => [b.name, b]));
  const parts = new Map((asset.parts || []).map(p => [p.name, p]));
  const cache = new Map();
  const ident = { R: IDENT_R, t: [0, 0, 0] };

  const get = (name, depth = 0) => {
    if (!name || name === 'root' || name === asset.name) return ident;
    if (cache.has(name)) return cache.get(name);
    if (depth > 128) throw new Error(`节点层级存在循环引用: "${name}"`);
    let local, parent;
    if (bones.has(name)) {
      const b = bones.get(name);
      const rot = b.rot || [0, 0, 0];
      local = { R: eulerToMat3(rot[0], rot[1], rot[2]), t: b.pos || [0, 0, 0] };
      parent = b.parent;
    } else if (parts.has(name)) {
      const p = parts.get(name);
      local = { R: IDENT_R, t: p.pivot || [0, 0, 0] };
      parent = p.parent;
    } else {
      return ident;
    }
    const P = get(parent, depth + 1);
    const w = { R: mulMat3(P.R, local.R), t: add3(P.t, mulMat3Vec3(P.R, local.t)) };
    cache.set(name, w);
    return w;
  };

  return {
    get,
    apply(name, p) {
      const w = get(name);
      return add3(w.t, mulMat3Vec3(w.R, p));
    },
  };
}

// 四元数 [x, y, z, w] 乘法 a ⊗ b
export function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export { eulerToQuat };

/**
 * 规划动画片段的循环时长：glTF 没有逐通道循环，同一片段内所有轨道必须在片段时长内整周期闭合，
 * 否则短周期轨道播完一次就冻结、循环时跳帧。
 * 优先寻找各周期的公倍数（≤ 8 倍最长周期、≤ 30 秒）；找不到时选择误差最小的时长并把各轨周期微调为其整除值。
 * @param {number[]} periods
 * @returns {{ duration: number, periods: number[], adjusted: boolean, maxErrPct: number }}
 */
export function planLoopDuration(periods) {
  const maxP = Math.max(...periods);
  const allSame = periods.every(p => Math.abs(p - maxP) / maxP < 1e-6);
  if (allSame) return { duration: maxP, periods: periods.slice(), adjusted: false, maxErrPct: 0 };

  const evalD = (D) => {
    let err = 0;
    const eff = periods.map(p => {
      const n = Math.max(1, Math.round(D / p));
      const e = D / n;
      err = Math.max(err, Math.abs(e - p) / p);
      return e;
    });
    return { err, eff };
  };

  // 1) 精确公倍数（容差 0.5%）
  for (let k = 1; k <= 8; k++) {
    const D = maxP * k;
    if (D > 30) break;
    const { err, eff } = evalD(D);
    if (err <= 0.005) return { duration: D, periods: eff, adjusted: err > 1e-9, maxErrPct: err * 100 };
  }

  // 2) 在 [maxP, min(6·maxP, 30s)] 内搜索误差最小的时长，轻微惩罚过长片段
  let best = null;
  const hi = Math.max(maxP, Math.min(maxP * 6, 30));
  const steps = 600;
  for (let i = 0; i <= steps; i++) {
    const D = maxP + (hi - maxP) * (i / steps);
    const { err, eff } = evalD(D);
    const score = err + 0.004 * (D / maxP);
    if (!best || score < best.score) best = { score, D, err, eff };
  }
  return { duration: best.D, periods: best.eff, adjusted: true, maxErrPct: best.err * 100 };
}
