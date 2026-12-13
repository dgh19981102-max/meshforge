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
        if (f.length >= 3) front.push(new Polygon(f));
        if (b.length >= 3) back.push(new Polygon(b));
        break;
      }
    }
  }
}

class Polygon {
  constructor(vertices) {
    this.vertices = vertices;
    this.plane = Plane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos);
  }
  clone() {
    return new Polygon(this.vertices.map(v => v.clone()));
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
  build(polygons, depth = 0) {
    if (!polygons.length) return;
    if (depth > 48) {
      this.polygons.push(...polygons);
      return;
    }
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
      this.front.build(front, depth + 1);
    }
    if (back.length) {
      if (!this.back) this.back = new BSPNode();
      this.back.build(back, depth + 1);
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

function polygonsToMesh(polygons, MeshClass, materialName) {
  const out = new MeshClass();
  out.material = materialName;
  for (const poly of polygons) {
    const verts = poly.vertices;
    if (verts.length < 3) continue;
    const base = out.positions.length;
    for (const v of verts) {
      out.addVertex(v.pos, v.normal, v.uv);
    }
    for (let i = 2; i < verts.length; i++) {
      out.addTri(base, base + i - 1, base + i);
    }
  }
  out.autoUV(1.0);
  return out;
}

export function csgOp(meshA, meshB, op, MeshClass) {
  const a = new BSPNode(meshToPolygons(meshA));
  const b = new BSPNode(meshToPolygons(meshB));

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
  }

  return polygonsToMesh(a.allPolygons(), MeshClass, meshA.material);
}
