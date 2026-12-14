// MeshForge 零依赖 3D BSP-Tree 布尔运算引擎（CSG: cut / union / intersect）
// 专为独游场景挖门洞、开窗、武器散热凹槽、护甲镂空设计，确保干净流形切割
import { add3, sub3, scale3, dot3, cross3, norm3, lerp } from './math.mjs';

const EPS = 1e-5;
const COPLANAR = 0;
const FRONT = 1;
const BACK = 2;
const SPANNING = 3;

class CSGVertex {
  constructor(pos, normal, uv) {
    this.pos = [pos[0], pos[1], pos[2]];
    this.normal = [normal[0], normal[1], normal[2]];
    this.uv = [uv[0], uv[1]];
  }
  clone() {
    return new CSGVertex(this.pos, this.normal, this.uv);
  }
  flip() {
    this.normal = [-this.normal[0], -this.normal[1], -this.normal[2]];
  }
  interpolate(other, t) {
    return new CSGVertex(
      [lerp(this.pos[0], other.pos[0], t), lerp(this.pos[1], other.pos[1], t), lerp(this.pos[2], other.pos[2], t)],
      norm3([lerp(this.normal[0], other.normal[0], t), lerp(this.normal[1], other.normal[1], t), lerp(this.normal[2], other.normal[2], t)]),
      [lerp(this.uv[0], other.uv[0], t), lerp(this.uv[1], other.uv[1], t)]
    );
  }
}

class Plane {
  constructor(normal, w) {
    this.normal = normal;
    this.w = w;
  }
  static fromPoints(a, b, c) {
    const n = norm3(cross3(sub3(b, a), sub3(c, a)));
    return new Plane(n, dot3(n, a));
  }
  clone() {
    return new Plane([...this.normal], this.w);
  }
  flip() {
    this.normal = [-this.normal[0], -this.normal[1], -this.normal[2]];
    this.w = -this.w;
  }
  splitPolygon(polygon, coplanarFront, coplanarBack, front, back) {
    let polygonType = 0;
    const types = [];
    for (let i = 0; i < polygon.vertices.length; i++) {
      const t = dot3(this.normal, polygon.vertices[i].pos) - this.w;
      const type = t < -EPS ? BACK : t > EPS ? FRONT : COPLANAR;
      polygonType |= type;
      types.push(type);
    }

    switch (polygonType) {
      case COPLANAR:
        (dot3(this.normal, polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
        break;
      case FRONT:
        front.push(polygon);
        break;
      case BACK:
        back.push(polygon);
        break;
      case SPANNING: {
        const f = [], b = [];
        for (let i = 0; i < polygon.vertices.length; i++) {
          const j = (i + 1) % polygon.vertices.length;
          const ti = types[i], tj = types[j];
          const vi = polygon.vertices[i], vj = polygon.vertices[j];
          if (ti !== BACK) f.push(vi);
          if (ti !== FRONT) b.push(ti !== BACK ? vi.clone() : vi);
          if ((ti | tj) === SPANNING) {
            const denom = dot3(this.normal, sub3(vj.pos, vi.pos));
            const t = Math.abs(denom) > 1e-10 ? (this.w - dot3(this.normal, vi.pos)) / denom : 0.5;
            const v = vi.interpolate(vj, Math.max(0, Math.min(1, t)));
            f.push(v);
            b.push(v.clone());
          }
        }
        if (f.length >= 3) front.push(new Polygon(f, polygon.plane));
        if (b.length >= 3) back.push(new Polygon(b, polygon.plane));
        break;
      }
    }
  }
}

class Polygon {
  // 切分出的子多边形继承父平面，避免前三点近似共线时重算出错误法线
  constructor(vertices, plane = null) {
    this.vertices = vertices;
    this.plane = plane ? plane.clone() : Plane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos);
  }
  clone() {
    return new Polygon(this.vertices.map(v => v.clone()), this.plane);
  }
  flip() {
    this.vertices.reverse().forEach(v => v.flip());
    this.plane.flip();
  }
}

class BSPNode {
  constructor(polygons) {
    this.plane = null;
    this.front = null;
    this.back = null;
    this.polygons = [];
    if (polygons && polygons.length) this.build(polygons);
  }
  clone() {
    const n = new BSPNode();
    n.plane = this.plane && this.plane.clone();
    n.front = this.front && this.front.clone();
    n.back = this.back && this.back.clone();
    n.polygons = this.polygons.map(p => p.clone());
    return n;
  }
  invert() {
    for (const p of this.polygons) p.flip();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  }
  clipPolygons(polygons) {
    if (!this.plane) return polygons.slice();
    let front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  }
  clipTo(bsp) {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  }
  allPolygons() {
    let polys = this.polygons.slice();
    if (this.front) polys = polys.concat(this.front.allPolygons());
    if (this.back) polys = polys.concat(this.back.allPolygons());
    return polys;
  }
  build(polygons) {
    // 注意：不能再用「深度超限就把剩余多边形塞进无平面节点」的兜底：
    // 凸体的 BSP 天然是一条与平面数等长的链，球/圆角盒轻松超过 48 层，
    // 无平面节点在 clipPolygons 里会全部放行，导致静默漏切。
    if (!polygons.length) return;
    if (!this.plane) {
      // 选中间多边形减少退化树深度
      this.plane = polygons[polygons.length >> 1].plane.clone();
    }
    const front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], this.polygons, this.polygons, front, back);
    }
    if (front.length) {
      if (!this.front) this.front = new BSPNode();
      this.front.build(front);
    }
    if (back.length) {
      if (!this.back) this.back = new BSPNode();
      this.back.build(back);
    }
  }
}

function meshToPolygons(mesh) {
  const polys = [];
  for (let t = 0; t < mesh.triangleCount; t++) {
    const i0 = mesh.indices[t * 3];
    const i1 = mesh.indices[t * 3 + 1];
    const i2 = mesh.indices[t * 3 + 2];
    const p0 = mesh.positions[i0], p1 = mesh.positions[i1], p2 = mesh.positions[i2];
    const e1 = sub3(p1, p0), e2 = sub3(p2, p0);
    const cr = cross3(e1, e2);
    if (Math.hypot(cr[0], cr[1], cr[2]) < 1e-9) continue;
    const fn = norm3(cr);
    polys.push(new Polygon([
      new CSGVertex(p0, mesh.normals[i0] || fn, mesh.uvs[i0] || [0, 0]),
      new CSGVertex(p1, mesh.normals[i1] || fn, mesh.uvs[i1] || [0, 0]),
      new CSGVertex(p2, mesh.normals[i2] || fn, mesh.uvs[i2] || [0, 0]),
    ]));
  }
  return polys;
}

// ===== 输出阶段：焦接 → 修复 T 型接缝 → 耳切三角化（保证水密流形） =====

// 均匀网格空间索引
class PointGrid {
  constructor(cell) {
    this.cell = cell;
    this.map = new Map();
  }
  key(ix, iy, iz) { return `${ix},${iy},${iz}`; }
  coord(v) { return Math.floor(v / this.cell); }
  insert(id, p) {
    const k = this.key(this.coord(p[0]), this.coord(p[1]), this.coord(p[2]));
    let list = this.map.get(k);
    if (!list) { list = []; this.map.set(k, list); }
    list.push(id);
  }
  // 遍历覆盖该包围盒的所有格子
  query(min, max, cb) {
    const x0 = this.coord(min[0]), x1 = this.coord(max[0]);
    const y0 = this.coord(min[1]), y1 = this.coord(max[1]);
    const z0 = this.coord(min[2]), z1 = this.coord(max[2]);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const list = this.map.get(this.key(x, y, z));
      if (list) for (const id of list) cb(id);
    }
  }
}

// 任意简单平面多边形（允许共线点）的耳切三角化，返回与环同向的三角形索引三元组
function triangulateLoop(loop, pts, normal) {
  if (loop.length === 3) return [[loop[0], loop[1], loop[2]]];
  const ax = Math.abs(normal[0]), ay = Math.abs(normal[1]), az = Math.abs(normal[2]);
  // 投影到法线主轴平面，并保持投影后方向与法线一致（逆时针）
  let u = 0, v = 1;
  if (ax >= ay && ax >= az) { u = 1; v = 2; if (normal[0] < 0) { u = 2; v = 1; } }
  else if (ay >= ax && ay >= az) { u = 2; v = 0; if (normal[1] < 0) { u = 0; v = 2; } }
  else { u = 0; v = 1; if (normal[2] < 0) { u = 1; v = 0; } }
  const P = (id) => [pts[id][u], pts[id][v]];
  const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

  let scale = 0;
  for (const id of loop) scale = Math.max(scale, Math.abs(P(id)[0]), Math.abs(P(id)[1]));
  const eps = Math.max(1e-18, (scale * scale + 1e-12) * 1e-12);
  const inTri = (p, a, b, c) =>
    cross2(a, b, p) >= -eps && cross2(b, c, p) >= -eps && cross2(c, a, p) >= -eps;

  const idx = loop.slice();
  const tris = [];
  let guard = idx.length * idx.length + 16;
  while (idx.length > 3 && guard-- > 0) {
    let found = false;
    for (let i = 0; i < idx.length; i++) {
      const ip = idx[(i - 1 + idx.length) % idx.length], ic = idx[i], inx = idx[(i + 1) % idx.length];
      const a = P(ip), b = P(ic), c = P(inx);
      if (cross2(a, b, c) <= eps) continue; // 凹点或共线点不是耳
      let blocked = false;
      for (const k of idx) {
        if (k === ip || k === ic || k === inx) continue;
        if (inTri(P(k), a, b, c)) { blocked = true; break; }
      }
      if (blocked) continue;
      tris.push([ip, ic, inx]);
      idx.splice(i, 1);
      found = true;
      break;
    }
    if (!found) break;
  }
  if (idx.length === 3) {
    if (cross2(P(idx[0]), P(idx[1]), P(idx[2])) > eps) tris.push([idx[0], idx[1], idx[2]]);
  } else if (idx.length > 3) {
    // 数值异常兜底：扇形剖分并丢弃退化三角
    for (let i = 1; i < idx.length - 1; i++) {
      if (cross2(P(idx[0]), P(idx[i]), P(idx[i + 1])) > eps) tris.push([idx[0], idx[i], idx[i + 1]]);
    }
  }
  return tris;
}

function polygonsToMesh(polygons, MeshClass, materialName) {
  const out = new MeshClass();
  out.material = materialName;
  if (!polygons.length) return out;

  // 尺度自适应容差
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const poly of polygons) for (const v of poly.vertices) for (let k = 0; k < 3; k++) {
    if (v.pos[k] < min[k]) min[k] = v.pos[k];
    if (v.pos[k] > max[k]) max[k] = v.pos[k];
  }
  const diag = Math.max(1e-6, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
  const weldTol = Math.max(diag * 1e-6, 1e-7);
  const tjTol = Math.max(diag * 1e-5, 1e-6);

  // 1. 在容差邻域内焦接重合顶点
  const pts = [];
  const weldGrid = new PointGrid(weldTol * 4);
  const weld = (p) => {
    let hit = -1;
    const lo = [p[0] - weldTol, p[1] - weldTol, p[2] - weldTol];
    const hi = [p[0] + weldTol, p[1] + weldTol, p[2] + weldTol];
    weldGrid.query(lo, hi, (id) => {
      if (hit !== -1) return;
      const q = pts[id];
      if (Math.abs(q[0] - p[0]) <= weldTol && Math.abs(q[1] - p[1]) <= weldTol && Math.abs(q[2] - p[2]) <= weldTol) hit = id;
    });
    if (hit !== -1) return hit;
    const id = pts.length;
    pts.push([p[0], p[1], p[2]]);
    weldGrid.insert(id, p);
    return id;
  };

  const loops = [];
  for (const poly of polygons) {
    const loop = [];
    for (const v of poly.vertices) {
      const id = weld(v.pos);
      if (loop.length === 0 || loop[loop.length - 1] !== id) loop.push(id);
    }
    while (loop.length > 1 && loop[0] === loop[loop.length - 1]) loop.pop();
    if (loop.length >= 3) loops.push({ loop, normal: poly.plane.normal });
  }

  // 2. 修复 T 型接缝：把落在多边形边内部的其他顶点插入该边
  const cell = Math.max(diag / 48, tjTol * 4);
  const grid = new PointGrid(cell);
  pts.forEach((p, id) => grid.insert(id, p));
  for (const L of loops) {
    const src = L.loop;
    const fixed = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      fixed.push(a);
      const pa = pts[a], pb = pts[b];
      const ab = sub3(pb, pa);
      const len2 = dot3(ab, ab);
      if (len2 < 1e-24) continue;
      const lo = [Math.min(pa[0], pb[0]) - tjTol, Math.min(pa[1], pb[1]) - tjTol, Math.min(pa[2], pb[2]) - tjTol];
      const hi = [Math.max(pa[0], pb[0]) + tjTol, Math.max(pa[1], pb[1]) + tjTol, Math.max(pa[2], pb[2]) + tjTol];
      const onEdge = [];
      const len = Math.sqrt(len2);
      grid.query(lo, hi, (id) => {
        if (id === a || id === b) return;
        const ap = sub3(pts[id], pa);
        const t = dot3(ap, ab) / len2;
        if (t * len <= tjTol || (1 - t) * len <= tjTol) return;
        const proj = [pa[0] + ab[0] * t, pa[1] + ab[1] * t, pa[2] + ab[2] * t];
        const d = Math.hypot(pts[id][0] - proj[0], pts[id][1] - proj[1], pts[id][2] - proj[2]);
        if (d <= tjTol) onEdge.push([t, id]);
      });
      if (onEdge.length) {
        onEdge.sort((x, y) => x[0] - y[0]);
        for (const [, id] of onEdge) if (fixed[fixed.length - 1] !== id) fixed.push(id);
      }
    }
    L.loop = fixed;
  }

  // 3. 耳切三角化（正确处理共线插入点，不产生退化三角）
  for (const L of loops) {
    const n = L.normal;
    for (const [a, b, c] of triangulateLoop(L.loop, pts, n)) {
      const base = out.positions.length;
      out.addVertex(pts[a], n, [0, 0]);
      out.addVertex(pts[b], n, [0, 0]);
      out.addVertex(pts[c], n, [0, 0]);
      out.addTri(base, base + 1, base + 2);
    }
  }
  out.autoUV(1.0);
  return out;
}

const MAX_CSG_POLYGONS = 40000;

export function csgOp(meshA, meshB, op, MeshClass) {
  const polysA = meshToPolygons(meshA);
  const polysB = meshToPolygons(meshB);
  if (polysA.length + polysB.length > MAX_CSG_POLYGONS) {
    throw new Error(`布尔运算输入过大（${polysA.length}+${polysB.length} 个三角面，上限 ${MAX_CSG_POLYGONS}），请先降低段数或先做布尔再细分`);
  }
  try {
    return csgCore(polysA, polysB, op, MeshClass, meshA.material);
  } catch (err) {
    if (err instanceof RangeError) {
      throw new Error('布尔运算 BSP 树过深（网格过于复杂），请降低参与布尔的网格段数');
    }
    throw err;
  }
}

function csgCore(polysA, polysB, op, MeshClass, material) {
  const a = new BSPNode(polysA);
  const b = new BSPNode(polysB);

  if (op === 'subtract') {
    a.invert();
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    a.invert();
  } else if (op === 'union') {
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
  } else if (op === 'intersect') {
    a.invert();
    b.clipTo(a);
    b.invert();
    a.clipTo(b);
    b.clipTo(a);
    a.build(b.allPolygons());
    a.invert();
  } else {
    throw new Error(`未知布尔运算: ${op}`);
  }

  return polygonsToMesh(a.allPolygons(), MeshClass, material);
}
