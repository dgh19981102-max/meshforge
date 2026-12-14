// MeshForge GamePipe 语义建模管道语言解析器与执行器（严格模式）
// 设计原则：任何无法确定含义的写法一律报错并给出修正建议，绝不静默产出坏数据（对 LLM Agent 至关重要）。
// 支持：递归嵌套 3D CSG 布尔(cut/union/intersect)、安全四则表达式、噪波起伏(noise)、一键贴地(ground)、
//       复合碰撞体(collider)、美术风格(style)、按材质静态合批(batch)、面数预算与层级引用校验、性能体检(lint)
import {
  Mesh,
  createBox,
  createCylinder,
  createSphere,
  createTorus,
  createLathe,
  createExtrude,
  createSweep,
  createRoundedBox,
} from './mesh.mjs';
import { MATERIAL_PRESETS } from './pbr.mjs';
import { ART_STYLES, PLATFORM_BUDGETS, BODY_TYPES, batchStaticParts, applyCelOutline, lintGameAsset } from './indie.mjs';
import { buildRestTransforms, planLoopDuration } from './scene.mjs';

// ===== 资源硬上限（防止 Agent 写出 array(1e6) / sphere(1, 9999, 9999) 把进程拖死或 OOM） =====
export const LIMITS = {
  maxSourceChars: 200000,
  maxStatements: 2000,
  maxPartTris: 200000,
  maxAssetTris: 600000,
  maxSegments: 256,
  maxArrayCount: 512,
  maxSubdivLevels: 3,
};

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ASSET_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const CLIP_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const ANIM_PROPS = ['pos_x', 'pos_y', 'pos_z', 'rot_x', 'rot_y', 'rot_z'];
const AXES = ['x', 'y', 'z'];
const TEX_SIZES = [32, 64, 128, 256, 512, 1024, 2048];
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// =========================================================================
// 词法辅助
// =========================================================================

function splitTopLevel(str, sep = ',') {
  const out = [];
  let depth = 0;
  let inStr = null;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (ch === inStr && str[i - 1] !== '\\') inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === sep && depth === 0) {
      out.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail.length > 0 || out.length > 0) out.push(tail);
  return out;
}

function findTopLevelChar(str, target) {
  let depth = 0, inStr = null;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inStr) { if (ch === inStr && str[i - 1] !== '\\') inStr = null; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === target && depth === 0) {
      // 跳过比较运算符形态（==, <=, >=, !=），GamePipe 不支持这些
      return i;
    }
  }
  return -1;
}

// 返回 start 处括号对应的闭合位置
function matchingClose(s, start) {
  let depth = 0, inStr = null;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (ch === inStr && s[i - 1] !== '\\') inStr = null; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// =========================================================================
// 安全四则表达式求值（数字、变量、+ - * / %、括号、一元正负、常用数学函数、pi）
// =========================================================================

const EXPR_FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs,
  min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round,
  rad: (d) => d * Math.PI / 180, deg: (r) => r * 180 / Math.PI,
};
const EXPR_CONSTS = { pi: Math.PI, PI: Math.PI };

function evalExpr(src, vars) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    const rest = src.slice(i);
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (num) { toks.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (id) { toks.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    if ('+-*/%(),'.includes(ch)) { toks.push({ t: ch }); i++; continue; }
    throw new Error(`无法解析的值 "${src}"（非法字符 "${ch}"；字符串请加引号）`);
  }
  let p = 0;
  const eat = (t) => { if (toks[p] && toks[p].t === t) { p++; return true; } return false; };
  const expr = () => {
    let v = term();
    for (;;) {
      if (eat('+')) v += term();
      else if (eat('-')) v -= term();
      else return v;
    }
  };
  const term = () => {
    let v = unary();
    for (;;) {
      if (eat('*')) v *= unary();
      else if (eat('/')) {
        const d = unary();
        if (d === 0) throw new Error(`表达式 "${src}" 出现除以 0`);
        v /= d;
      } else if (eat('%')) v %= unary();
      else return v;
    }
  };
  const unary = () => {
    if (eat('-')) return -unary();
    if (eat('+')) return unary();
    return primary();
  };
  const primary = () => {
    const tk = toks[p++];
    if (!tk) throw new Error(`表达式 "${src}" 不完整`);
    if (tk.t === 'num') return tk.v;
    if (tk.t === '(') {
      const v = expr();
      if (!eat(')')) throw new Error(`表达式 "${src}" 括号不匹配`);
      return v;
    }
    if (tk.t === 'id') {
      if (toks[p] && toks[p].t === '(') {
        const fn = EXPR_FUNCS[tk.v];
        if (!fn) throw new Error(`未知数学函数 "${tk.v}"，可用: ${Object.keys(EXPR_FUNCS).join(', ')}`);
        p++;
        const args = [];
        if (!eat(')')) {
          do { args.push(expr()); } while (eat(','));
          if (!eat(')')) throw new Error(`表达式 "${src}" 函数调用括号不匹配`);
        }
        return fn(...args);
      }
      if (hasOwn(vars, tk.v)) {
        const v = vars[tk.v];
        if (typeof v !== 'number') throw new Error(`变量 "${tk.v}" 不是数值，不能参与运算`);
        return v;
      }
      if (hasOwn(EXPR_CONSTS, tk.v)) return EXPR_CONSTS[tk.v];
      throw new Error(`未定义的变量 "${tk.v}"（若是字符串请加引号，如 "${tk.v}"；变量需先用 let 声明）`);
    }
    throw new Error(`表达式 "${src}" 语法错误（意外的 "${tk.t}"）`);
  };
  const v = expr();
  if (p !== toks.length) throw new Error(`表达式 "${src}" 语法错误`);
  if (!Number.isFinite(v)) throw new Error(`表达式 "${src}" 的结果不是有限数值`);
  return v;
}

function parseValue(raw, vars = {}) {
  const s = raw.trim();
  if (!s) throw new Error('参数为空（检查是否多写或少写了逗号）');
  const q = s[0];
  if (q === '"' || q === "'") {
    if (s.length < 2 || s[s.length - 1] !== q) throw new Error(`字符串引号未闭合: ${s}`);
    return s.slice(1, -1);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (q === '[' && matchingClose(s, 0) === s.length - 1) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').filter((x, i, arr) => !(x === '' && i === arr.length - 1)).map(item => parseValue(item, vars));
  }
  if (q === '(' && matchingClose(s, 0) === s.length - 1) {
    const parts = splitTopLevel(s.slice(1, -1).trim(), ',');
    if (parts.length > 1) return parts.map(item => parseValue(item, vars));
  }
  if (hasOwn(vars, s)) return vars[s];
  return evalExpr(s, vars);
}

function parseCall(expr, vars, rawArgsOnly = false) {
  const idx = expr.indexOf('(');
  if (idx === -1 || !expr.endsWith(')') || matchingClose(expr, idx) !== expr.length - 1) {
    throw new Error(`语法错误，期望形如 name(...) 的函数调用: "${expr}"`);
  }
  const name = expr.slice(0, idx).trim();
  if (!IDENT.test(name)) throw new Error(`非法的函数名 "${name}"`);
  const argStr = expr.slice(idx + 1, -1).trim();
  if (rawArgsOnly) return { name, rawArgStr: argStr };
  const posArgs = [];
  const kwArgs = {};
  if (argStr.length > 0) {
    for (const part of splitTopLevel(argStr, ',')) {
      const eqIdx = findTopLevelChar(part, '=');
      if (eqIdx !== -1) {
        const k = part.slice(0, eqIdx).trim();
        if (!IDENT.test(k)) throw new Error(`${name}(): 非法参数名 "${k}"`);
        if (hasOwn(kwArgs, k)) throw new Error(`${name}(): 参数 "${k}" 重复指定`);
        kwArgs[k] = parseValue(part.slice(eqIdx + 1), vars);
      } else {
        if (Object.keys(kwArgs).length > 0) throw new Error(`${name}(): 位置参数不能写在关键字参数之后`);
        posArgs.push(parseValue(part, vars));
      }
    }
  }
  return { name, posArgs, kwArgs };
}

// =========================================================================
// 参数绑定与类型校验
// =========================================================================

function bind(fn, args, kw, posNames, kwNames = posNames, aliases = {}) {
  if (args.length > posNames.length) {
    throw new Error(`${fn}() 最多接受 ${posNames.length} 个位置参数 (${posNames.join(', ') || '无'})，实际传了 ${args.length} 个`);
  }
  const out = {};
  posNames.forEach((n, i) => { if (i < args.length) out[n] = args[i]; });
  for (const [k, v] of Object.entries(kw)) {
    const key = hasOwn(aliases, k) ? aliases[k] : k;
    if (!kwNames.includes(key)) {
      const allowed = [...kwNames, ...Object.keys(aliases)];
      throw new Error(`${fn}() 不支持参数 "${k}"，可用参数: ${allowed.join(', ') || '无'}`);
    }
    if (out[key] !== undefined) throw new Error(`${fn}() 参数 "${key}" 被重复指定（位置参数与关键字参数冲突）`);
    out[key] = v;
  }
  return out;
}

function num(fn, name, v, def, opt = {}) {
  if (v === undefined) return def;
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new Error(`${fn}(): 参数 ${name} 必须是数值，实际为 ${JSON.stringify(v)}`);
  }
  if (opt.int && !Number.isInteger(v)) throw new Error(`${fn}(): 参数 ${name} 必须是整数，实际为 ${v}`);
  if (opt.gt !== undefined && !(v > opt.gt)) throw new Error(`${fn}(): 参数 ${name} 必须大于 ${opt.gt}，实际为 ${v}`);
  if (opt.min !== undefined && v < opt.min) throw new Error(`${fn}(): 参数 ${name} 不能小于 ${opt.min}，实际为 ${v}`);
  if (opt.max !== undefined && v > opt.max) throw new Error(`${fn}(): 参数 ${name} 不能大于 ${opt.max}，实际为 ${v}`);
  return v;
}

function bool(fn, name, v, def) {
  if (v === undefined) return def;
  if (typeof v !== 'boolean') throw new Error(`${fn}(): 参数 ${name} 必须是 true 或 false，实际为 ${JSON.stringify(v)}`);
  return v;
}

function oneOf(fn, name, v, def, allowed) {
  if (v === undefined) return def;
  if (typeof v !== 'string' || !allowed.includes(v)) {
    throw new Error(`${fn}(): 参数 ${name} 只能是 ${allowed.map(a => `"${a}"`).join(' / ')}，实际为 ${JSON.stringify(v)}`);
  }
  return v;
}

function vec(fn, name, v, def, len = 3) {
  if (v === undefined) return def;
  if (!Array.isArray(v) || v.length !== len || v.some(x => typeof x !== 'number' || !Number.isFinite(x))) {
    throw new Error(`${fn}(): 参数 ${name} 必须是 ${len} 个数值组成的数组，例如 [${new Array(len).fill(0).join(', ')}]，实际为 ${JSON.stringify(v)}`);
  }
  return [...v];
}

function pointList(fn, name, v, dim, minCount) {
  if (!Array.isArray(v) || v.length < minCount) {
    throw new Error(`${fn}(): 参数 ${name} 必须是至少 ${minCount} 个点的数组`);
  }
  v.forEach((p, i) => {
    if (!Array.isArray(p) || p.length !== dim || p.some(x => typeof x !== 'number' || !Number.isFinite(x))) {
      throw new Error(`${fn}(): ${name}[${i}] 必须是 ${dim} 个数值，实际为 ${JSON.stringify(p)}`);
    }
  });
  return v.map(p => [...p]);
}

function identName(fn, what, v, re = IDENT) {
  if (typeof v !== 'string' || !re.test(v)) {
    const rule = re === IDENT ? '字母/下划线开头，仅含字母、数字、下划线，最长 64' : '仅含字母、数字、下划线、连字符，最长 64';
    throw new Error(`${fn}: ${what} ${JSON.stringify(v)} 不合法（${rule}）`);
  }
  if (v === 'root') throw new Error(`${fn}: "root" 是保留名，不能用作${what}`);
  return v;
}

function seg(fn, name, v, def, min = 3) {
  return num(fn, name, v, def, { int: true, min, max: LIMITS.maxSegments });
}

function budget(fn, predicted) {
  if (predicted > LIMITS.maxPartTris) {
    throw new Error(`${fn}: 预计生成 ${Math.round(predicted)} 个三角面，超过单部件上限 ${LIMITS.maxPartTris}，请降低段数或次数`);
  }
}

// =========================================================================
// 原语
// =========================================================================

function createPrimitive(fn, args, kw) {
  switch (fn) {
    case 'box': {
      const a = bind(fn, args, kw, ['w', 'h', 'd', 'bevel']);
      return createBox(
        num(fn, 'w', a.w, 1, { gt: 0 }), num(fn, 'h', a.h, 1, { gt: 0 }), num(fn, 'd', a.d, 1, { gt: 0 }),
        num(fn, 'bevel', a.bevel, 0, { min: 0 }),
      );
    }
    case 'cyl':
    case 'cylinder': {
      // 两种写法：cyl(r, h) 或 cyl(rTop, rBot, h, seg)；也可全部用关键字参数
      const pos = args.length === 2 ? ['r', 'h'] : ['rTop', 'rBot', 'h', 'seg'];
      const a = bind(fn, args, kw, pos, ['r', 'rTop', 'rBot', 'h', 'seg']);
      if (a.r !== undefined && (a.rTop !== undefined || a.rBot !== undefined)) {
        throw new Error(`${fn}(): r 不能与 rTop/rBot 同时指定`);
      }
      const r = num(fn, 'r', a.r, undefined, { min: 0 });
      const rTop = num(fn, 'rTop', a.rTop, r ?? 0.5, { min: 0 });
      const rBot = num(fn, 'rBot', a.rBot, r ?? rTop, { min: 0 });
      if (rTop === 0 && rBot === 0) throw new Error(`${fn}(): 上下半径不能同时为 0`);
      const s = seg(fn, 'seg', a.seg, 16);
      budget(fn, s * 4);
      return createCylinder(rTop, rBot, num(fn, 'h', a.h, 1, { gt: 0 }), s);
    }
    case 'cone': {
      const a = bind(fn, args, kw, ['r', 'h', 'seg']);
      const s = seg(fn, 'seg', a.seg, 16);
      budget(fn, s * 4);
      return createCylinder(0, num(fn, 'r', a.r, 0.5, { gt: 0 }), num(fn, 'h', a.h, 1, { gt: 0 }), s);
    }
    case 'sphere': {
      const a = bind(fn, args, kw, ['r', 'segU', 'segV']);
      const su = seg(fn, 'segU', a.segU, 16, 4);
      const sv = seg(fn, 'segV', a.segV, 12, 3);
      budget(fn, su * sv * 2);
      return createSphere(num(fn, 'r', a.r, 0.5, { gt: 0 }), su, sv);
    }
    case 'torus': {
      const a = bind(fn, args, kw, ['major', 'minor', 'segMajor', 'segMinor']);
      const smj = seg(fn, 'segMajor', a.segMajor, 24, 6);
      const smn = seg(fn, 'segMinor', a.segMinor, 10, 4);
      budget(fn, smj * smn * 2);
      return createTorus(num(fn, 'major', a.major, 0.5, { gt: 0 }), num(fn, 'minor', a.minor, 0.12, { gt: 0 }), smj, smn);
    }
    case 'lathe': {
      const a = bind(fn, args, kw, ['points', 'seg']);
      if (a.points === undefined) throw new Error('lathe() 缺少轮廓点 points，例如 lathe([[0.1, 0], [0.12, 0.5]], 16)');
      const pts = pointList(fn, 'points', a.points, 2, 2);
      if (pts.some(p => p[0] < 0)) throw new Error('lathe(): 轮廓点半径（第 1 个分量）不能为负');
      const s = seg(fn, 'seg', a.seg, 18, 4);
      budget(fn, (pts.length - 1) * s * 2 + s * 2);
      return createLathe(pts, s);
    }
    case 'extrude': {
      const a = bind(fn, args, kw, ['points', 'depth', 'bevel']);
      if (a.points === undefined) throw new Error('extrude() 缺少轮廓点 points');
      const pts = pointList(fn, 'points', a.points, 2, 3);
      if (pts.length > 500) throw new Error('extrude(): 轮廓点不能超过 500 个');
      return createExtrude(pts, num(fn, 'depth', a.depth, 0.2, { gt: 0 }), num(fn, 'bevel', a.bevel, 0, { min: 0 }));
    }
    case 'sweep': {
      const a = bind(fn, args, kw, ['points', 'radius', 'seg', 'subdiv', 'cap']);
      if (a.points === undefined) throw new Error('sweep() 缺少路径点 points');
      const pts = pointList(fn, 'points', a.points, 3, 2);
      let radius = a.radius === undefined ? 0.05 : a.radius;
      if (Array.isArray(radius)) {
        if (!radius.length || radius.some(r => typeof r !== 'number' || !(r > 0))) {
          throw new Error('sweep(): radius 数组中每个值都必须是正数');
        }
      } else {
        radius = num(fn, 'radius', radius, 0.05, { gt: 0 });
      }
      const s = seg(fn, 'seg', a.seg, 12, 4);
      const sub = num(fn, 'subdiv', a.subdiv, 6, { int: true, min: 2, max: 64 });
      budget(fn, (pts.length - 1) * sub * s * 2 + s * 2);
      return createSweep(pts, radius, s, sub, bool(fn, 'cap', a.cap, true));
    }
    case 'rbox': {
      const a = bind(fn, args, kw, ['w', 'h', 'd', 'r', 'seg'], ['w', 'h', 'd', 'r', 'seg'], { radius: 'r' });
      const s = num(fn, 'seg', a.seg, 3, { int: true, min: 1, max: 6 });
      return createRoundedBox(
        num(fn, 'w', a.w, 1, { gt: 0 }), num(fn, 'h', a.h, 1, { gt: 0 }), num(fn, 'd', a.d, 1, { gt: 0 }),
        num(fn, 'r', a.r, 0.12, { gt: 0 }), s,
      );
    }
    default:
      throw new Error(`未知原语: "${fn}"，可用: box, cyl, cone, sphere, torus, lathe, extrude, sweep, rbox`);
  }
}

// =========================================================================
// 修改器
// =========================================================================

function requireMeta(meta, fn) {
  if (!meta) throw new Error(`${fn}() 只能用于部件主管道，不能写在 cut()/union()/intersect() 子管道里`);
}

function applyModifier(mesh, meta, fn, args, kw) {
  const tris = mesh.triangleCount;
  switch (fn) {
    case 'move':
    case 'pos': {
      const a = bind(fn, args, kw, ['x', 'y', 'z']);
      mesh.translate(num(fn, 'x', a.x, 0), num(fn, 'y', a.y, 0), num(fn, 'z', a.z, 0));
      break;
    }
    case 'rot':
    case 'rotate': {
      const a = bind(fn, args, kw, ['x', 'y', 'z']);
      mesh.rotate(num(fn, 'x', a.x, 0), num(fn, 'y', a.y, 0), num(fn, 'z', a.z, 0));
      break;
    }
    case 'scale': {
      const a = bind(fn, args, kw, ['x', 'y', 'z']);
      const x = num(fn, 'x', a.x, 1);
      const y = num(fn, 'y', a.y, x);
      const z = num(fn, 'z', a.z, x);
      if (x === 0 || y === 0 || z === 0) throw new Error('scale(): 缩放系数不能为 0（会把网格压扁成退化面）');
      mesh.scale(x, y, z);
      break;
    }
    case 'mirror': {
      const a = bind(fn, args, kw, ['axis']);
      budget(fn, tris * 2);
      mesh.mirror(oneOf(fn, 'axis', a.axis, 'x', AXES));
      break;
    }
    case 'array': {
      const a = bind(fn, args, kw, ['count', 'dx', 'dy', 'dz']);
      const count = num(fn, 'count', a.count, 2, { int: true, min: 1, max: LIMITS.maxArrayCount });
      budget(fn, tris * count);
      mesh.array(count, num(fn, 'dx', a.dx, 0), num(fn, 'dy', a.dy, 0), num(fn, 'dz', a.dz, 0));
      break;
    }
    case 'radial': {
      const a = bind(fn, args, kw, ['count', 'axis', 'radius']);
      const count = num(fn, 'count', a.count, 6, { int: true, min: 1, max: LIMITS.maxArrayCount });
      budget(fn, tris * count);
      mesh.radial(count, oneOf(fn, 'axis', a.axis, 'z', AXES), num(fn, 'radius', a.radius, 0));
      break;
    }
    case 'taper': {
      const a = bind(fn, args, kw, ['axis', 'factor']);
      mesh.taper(oneOf(fn, 'axis', a.axis, 'y', AXES), num(fn, 'factor', a.factor, 0.5, { min: 0 }));
      break;
    }
    case 'twist': {
      const a = bind(fn, args, kw, ['axis', 'angle']);
      mesh.twist(oneOf(fn, 'axis', a.axis, 'y', AXES), num(fn, 'angle', a.angle, 90));
      break;
    }
    case 'shear': {
      const a = bind(fn, args, kw, ['axis', 'by', 'amount']);
      const axis = oneOf(fn, 'axis', a.axis, 'x', AXES);
      const by = oneOf(fn, 'by', a.by, 'y', AXES);
      if (axis === by) throw new Error('shear(): axis 与 by 不能是同一个轴');
      mesh.shear(axis, by, num(fn, 'amount', a.amount, 0.2));
      break;
    }
    case 'noise': {
      const a = bind(fn, args, kw, ['amp', 'freq', 'seed']);
      if (tris < 64) budget(fn, tris * 4);
      mesh.displaceNoise(num(fn, 'amp', a.amp, 0.04), num(fn, 'freq', a.freq, 2.0, { gt: 0 }), num(fn, 'seed', a.seed, 7, { int: true }));
      break;
    }
    case 'subdiv': {
      bind(fn, args, kw, []);
      budget(fn, tris * 4);
      mesh.subdivideLinear();
      break;
    }
    case 'smooth_subdiv':
    case 'subsurf': {
      const a = bind(fn, args, kw, ['levels']);
      const levels = num(fn, 'levels', a.levels, 1, { int: true, min: 1, max: LIMITS.maxSubdivLevels });
      budget(fn, tris * Math.pow(4, levels));
      mesh.smoothSubdiv(levels);
      break;
    }
    case 'ground': {
      const a = bind(fn, args, kw, ['y']);
      mesh.ground(num(fn, 'y', a.y, 0));
      break;
    }
    case 'smooth': {
      const a = bind(fn, args, kw, ['angle']);
      mesh.recomputeNormals(num(fn, 'angle', a.angle, 35, { min: 0, max: 180 }));
      break;
    }
    case 'uv': {
      const a = bind(fn, args, kw, ['scale']);
      mesh.autoUV(num(fn, 'scale', a.scale, 1.0, { gt: 0 }));
      break;
    }
    case 'mat': {
      const a = bind(fn, args, kw, ['name']);
      const mName = a.name === undefined ? 'gunmetal' : a.name;
      if (typeof mName !== 'string' || !MATERIAL_PRESETS[mName] || mName === 'cel_outline') {
        throw new Error(`未知材质预设 ${JSON.stringify(mName)}，可用: ${Object.keys(MATERIAL_PRESETS).filter(k => k !== 'cel_outline').join(', ')}`);
      }
      mesh.material = mName;
      break;
    }
    case 'parent': {
      requireMeta(meta, fn);
      const a = bind(fn, args, kw, ['name']);
      meta.parent = identName('parent()', '父节点名', a.name);
      break;
    }
    case 'pivot': {
      requireMeta(meta, fn);
      const a = bind(fn, args, kw, ['x', 'y', 'z']);
      meta.pivot = [num(fn, 'x', a.x, 0), num(fn, 'y', a.y, 0), num(fn, 'z', a.z, 0)];
      break;
    }
    case 'collider': {
      requireMeta(meta, fn);
      bind(fn, args, kw, []);
      meta.addCollider = true;
      break;
    }
    case 'no_outline': {
      requireMeta(meta, fn);
      bind(fn, args, kw, []);
      meta.noOutline = true;
      break;
    }
    default:
      throw new Error(`未知管道修改器: "${fn}"，可用: move, rot, scale, mirror, array, radial, taper, twist, shear, noise, subdiv, smooth_subdiv, ground, smooth, uv, mat, parent, pivot, collider, no_outline, cut, union, intersect`);
  }
  if (mesh.triangleCount > LIMITS.maxPartTris) {
    throw new Error(`${fn}() 之后网格达到 ${mesh.triangleCount} 个三角面，超过单部件上限 ${LIMITS.maxPartTris}`);
  }
}

// 递归求值网格管道表达式（支持在 cut(...) / union(...) / intersect(...) 中任意嵌套子管道）
function evalMeshPipeline(exprStr, vars, meta = null) {
  const stages = splitTopLevel(exprStr, '|');
  if (stages.length === 0 || !stages[0]) throw new Error('网格管道为空');

  const first = parseCall(stages[0], vars);
  const mesh = createPrimitive(first.name, first.posArgs, first.kwArgs);

  for (let i = 1; i < stages.length; i++) {
    const stage = stages[i];
    if (!stage) throw new Error('管道中出现空阶段（检查是否多写了 "|"）');
    const fnName = stage.slice(0, Math.max(0, stage.indexOf('('))).trim();

    if (fnName === 'cut' || fnName === 'union' || fnName === 'intersect') {
      const { rawArgStr } = parseCall(stage, vars, true);
      if (!rawArgStr) throw new Error(`${fnName}() 需要一个子网格管道，例如 ${fnName}(box(1, 1, 1) | move(0, 0.5, 0))`);
      const otherMesh = evalMeshPipeline(rawArgStr, vars, null);
      const opMap = { cut: 'subtract', union: 'union', intersect: 'intersect' };
      mesh.booleanOp(otherMesh, opMap[fnName]);
      continue;
    }

    const op = parseCall(stage, vars);
    applyModifier(mesh, meta, op.name, op.posArgs, op.kwArgs);
  }

  for (const p of mesh.positions) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
      throw new Error('网格中出现非有限坐标（NaN/Infinity），请检查参数');
    }
  }
  return mesh;
}

function preprocessStatements(source) {
  const rawLines = source.split(/\r?\n/);
  const cleaned = [];
  for (const line of rawLines) {
    let inStr = null;
    let cut = line.length;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inStr) { if (ch === inStr && line[i - 1] !== '\\') inStr = null; continue; }
      if (ch === '"' || ch === "'") { inStr = ch; continue; }
      if (ch === '#' || (ch === '/' && line[i + 1] === '/')) {
        cut = i;
        break;
      }
    }
    const t = line.slice(0, cut).trim();
    if (t) cleaned.push(t);
  }

  const stmts = [];
  let buf = '';
  let depth = 0;
  for (const line of cleaned) {
    if (buf && (depth > 0 || line.startsWith('|'))) {
      buf += ' ' + line;
    } else {
      if (buf) stmts.push(buf);
      buf = line;
    }
    let inStr = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inStr) { if (ch === inStr && line[i - 1] !== '\\') inStr = null; continue; }
      if (ch === '"' || ch === "'") { inStr = ch; continue; }
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
    }
  }
  if (buf) stmts.push(buf);
  if (depth !== 0) throw new Error('脚本括号不匹配（存在未闭合的 "(" 或 "["）');
  return stmts;
}

const STMT_RE = /^(asset|socket|collider|bone|anim)\s*\(/;

/**
 * 编译 GamePipe 脚本，支持 runtimeOverrides（来自 Studio 或 CLI 覆盖画风/合批/描边）
 */
export function compileGamePipe(source, runtimeOverrides = {}) {
  const t0 = performance.now();
  if (typeof source !== 'string') throw new Error('GamePipe 脚本必须是字符串');
  if (source.length > LIMITS.maxSourceChars) throw new Error(`脚本过长（${source.length} 字符，上限 ${LIMITS.maxSourceChars}）`);
  const stmts = preprocessStatements(source);
  if (stmts.length > LIMITS.maxStatements) throw new Error(`语句过多（${stmts.length} 条，上限 ${LIMITS.maxStatements}）`);

  let asset = {
    name: 'unnamed_asset',
    texSize: 128,
    lodRatios: [1.0, 0.52, 0.25],
    style: 'pbr_standard',
    autoGround: false,
    autoBatch: false,
    outline: false,
    outlineWidth: 0.015,
    bodyType: null,
    budget: { platform: 'pc_indie' },
    parts: [],
    sockets: [],
    bones: [],
    animations: [],
    animClips: [],
    colliders: [],
    collider: null,
    vars: {},
    stats: {},
    warnings: [],
    lint: null,
  };
  let totalTris = 0;

  for (let sIdx = 0; sIdx < stmts.length; sIdx++) {
    const stmt = stmts[sIdx];
    try {
      const head = STMT_RE.exec(stmt);
      if (head && head[1] === 'asset') {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const fn = 'asset';
        const a = bind(fn, posArgs, kwArgs, ['name'],
          ['name', 'tex', 'lods', 'style', 'ground', 'batch', 'outline', 'outlineWidth', 'platform', 'maxTris', 'maxDrawCalls', 'body']);
        if (a.name !== undefined) asset.name = identName('asset()', '资产名', a.name, ASSET_NAME);
        if (a.tex !== undefined) {
          const tex = num(fn, 'tex', a.tex, 128, { int: true });
          if (!TEX_SIZES.includes(tex)) throw new Error(`asset(): tex 只能是 ${TEX_SIZES.join(' / ')}`);
          asset.texSize = tex;
        }
        if (a.lods !== undefined) {
          if (!Array.isArray(a.lods) || a.lods.length < 1 || a.lods.length > 4) throw new Error('asset(): lods 必须是 1~4 个比例组成的数组，例如 [1.0, 0.5, 0.25]');
          const lods = a.lods.map((r, i) => num(fn, `lods[${i}]`, r, 1, { gt: 0, max: 1 }));
          if (lods[0] !== 1) throw new Error('asset(): lods[0] 必须是 1.0（LOD0 即原始网格）');
          for (let i = 1; i < lods.length; i++) if (lods[i] > lods[i - 1]) throw new Error('asset(): lods 比例必须逐级递减');
          asset.lodRatios = lods;
        }
        asset.style = oneOf(fn, 'style', a.style, asset.style, Object.keys(ART_STYLES));
        asset.autoGround = bool(fn, 'ground', a.ground, asset.autoGround);
        asset.autoBatch = bool(fn, 'batch', a.batch, asset.autoBatch);
        if (a.outline !== undefined) asset.outline = bool(fn, 'outline', a.outline, false);
        asset.outlineWidth = num(fn, 'outlineWidth', a.outlineWidth, asset.outlineWidth, { gt: 0, max: 0.2 });
        asset.budget.platform = oneOf(fn, 'platform', a.platform, asset.budget.platform, Object.keys(PLATFORM_BUDGETS));
        if (a.maxTris !== undefined) asset.budget.maxTris = num(fn, 'maxTris', a.maxTris, 0, { int: true, gt: 0 });
        if (a.maxDrawCalls !== undefined) asset.budget.maxDrawCalls = num(fn, 'maxDrawCalls', a.maxDrawCalls, 0, { int: true, gt: 0 });
        if (a.body !== undefined) asset.bodyType = oneOf(fn, 'body', a.body, null, BODY_TYPES);
        continue;
      }

      if (head && head[1] === 'socket') {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const fn = 'socket';
        // 兼容 socket("name", x, y, z) 写法
        let a;
        if (posArgs.length === 4 && posArgs.slice(1).every(v => typeof v === 'number')) {
          a = bind(fn, [posArgs[0]], kwArgs, ['name'], ['name', 'rot', 'parent']);
          a.pos = posArgs.slice(1);
        } else {
          a = bind(fn, posArgs, kwArgs, ['name', 'pos'], ['name', 'pos', 'rot', 'parent']);
        }
        const name = identName('socket()', '挂点名', a.name === undefined ? `socket_${asset.sockets.length}` : a.name);
        asset.sockets.push({
          name,
          pos: vec(fn, 'pos', a.pos, [0, 0, 0]),
          rot: vec(fn, 'rot', a.rot, [0, 0, 0]),
          parent: a.parent === undefined ? null : identName('socket()', '父节点名', a.parent),
        });
        continue;
      }

      if (head && head[1] === 'collider') {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const fn = 'collider';
        const a = bind(fn, posArgs, kwArgs, ['name', 'center', 'size']);
        const name = identName('collider()', '碰撞体名', a.name === undefined ? `col_${asset.colliders.length}` : a.name);
        const center = vec(fn, 'center', a.center, [0, 0, 0]);
        const size = vec(fn, 'size', a.size, [1, 1, 1]);
        if (size.some(v => !(v > 0))) throw new Error('collider(): size 各分量必须为正数');
        asset.colliders.push({
          name,
          center,
          size,
          min: [center[0] - size[0] * 0.5, center[1] - size[1] * 0.5, center[2] - size[2] * 0.5],
          max: [center[0] + size[0] * 0.5, center[1] + size[1] * 0.5, center[2] + size[2] * 0.5],
        });
        continue;
      }

      if (head && head[1] === 'bone') {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const fn = 'bone';
        const a = bind(fn, posArgs, kwArgs, ['name'], ['name', 'parent', 'pos', 'rot']);
        if (a.name === undefined) throw new Error('bone() 缺少骨骼名');
        const name = identName('bone()', '骨骼名', a.name);
        let parent = null;
        if (a.parent !== undefined && a.parent !== 'root') parent = identName('bone()', '父骨骼名', a.parent);
        asset.bones.push({ name, parent, pos: vec(fn, 'pos', a.pos, [0, 0, 0]), rot: vec(fn, 'rot', a.rot, [0, 0, 0]) });
        continue;
      }

      if (head && head[1] === 'anim') {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const fn = 'anim';
        const a = bind(fn, posArgs, kwArgs, ['name', 'target'], ['name', 'target', 'prop', 'amp', 'period', 'phase', 'offset']);
        if (a.target === undefined) throw new Error('anim() 缺少 target（要驱动的骨骼或部件名）');
        asset.animations.push({
          name: identName('anim()', '动画片段名', a.name === undefined ? 'idle' : a.name, CLIP_NAME),
          target: identName('anim()', 'target', a.target),
          prop: oneOf(fn, 'prop', a.prop, 'rot_y', ANIM_PROPS),
          amp: num(fn, 'amp', a.amp, 15),
          period: num(fn, 'period', a.period, 2.0, { min: 0.05, max: 60 }),
          phase: num(fn, 'phase', a.phase, 0),
          offset: num(fn, 'offset', a.offset, 0),
        });
        continue;
      }

      if (/^(let|const)\s+/.test(stmt)) {
        const body = stmt.replace(/^(let|const)\s+/, '');
        const eq = findTopLevelChar(body, '=');
        if (eq === -1) throw new Error('变量声明缺少 "="');
        const vname = body.slice(0, eq).trim();
        if (!IDENT.test(vname)) throw new Error(`非法变量名 "${vname}"`);
        if (hasOwn(EXPR_FUNCS, vname) || hasOwn(EXPR_CONSTS, vname)) throw new Error(`变量名 "${vname}" 与内置函数/常量冲突`);
        asset.vars[vname] = parseValue(body.slice(eq + 1), asset.vars);
        continue;
      }

      const eqIdx = findTopLevelChar(stmt, '=');
      if (eqIdx === -1) throw new Error(`无法识别的语句: "${stmt}"（部件写法: name = 原语(...) | 修改器(...)）`);
      const partName = identName('部件', '部件名', stmt.slice(0, eqIdx).trim());
      if (asset.parts.some(p => p.name === partName)) throw new Error(`部件名 "${partName}" 重复`);
      const rhs = stmt.slice(eqIdx + 1).trim();

      const meta = { parent: null, pivot: null, addCollider: false, noOutline: false };
      const mesh = evalMeshPipeline(rhs, asset.vars, meta);

      totalTris += mesh.triangleCount;
      if (totalTris > LIMITS.maxAssetTris) {
        throw new Error(`资产总面数达到 ${totalTris}，超过上限 ${LIMITS.maxAssetTris}`);
      }

      if (meta.pivot) {
        mesh.translate(-meta.pivot[0], -meta.pivot[1], -meta.pivot[2]);
      }

      const lodMeshes = asset.lodRatios.map((ratio, idx) =>
        idx === 0 ? mesh : mesh.simplifyLOD(ratio)
      );

      asset.parts.push({
        name: partName,
        mesh,
        parent: meta.parent,
        pivot: meta.pivot || [0, 0, 0],
        lodMeshes,
        noOutline: meta.noOutline,
        addCollider: meta.addCollider,
      });
    } catch (err) {
      throw new Error(`第 ${sIdx + 1} 条语句执行失败: ${err.message}\n  > ${stmt.length > 300 ? stmt.slice(0, 300) + ' …' : stmt}`);
    }
  }

  validateReferences(asset);

  // 应用运行时覆盖（来自 Studio 下拉框或 CLI 开关）
  if (runtimeOverrides.style) asset.style = oneOf('overrides', 'style', runtimeOverrides.style, asset.style, Object.keys(ART_STYLES));
  if (runtimeOverrides.batch !== undefined) asset.autoBatch = Boolean(runtimeOverrides.batch);
  if (runtimeOverrides.outline !== undefined) asset.outline = Boolean(runtimeOverrides.outline);

  const stylePreset = ART_STYLES[asset.style] || ART_STYLES.pbr_standard;
  if (runtimeOverrides.outline === undefined && stylePreset.outline) {
    asset.outline = true;
    asset.outlineWidth = stylePreset.outlineWidth;
  }

  // 碰撞体：部件级 collider() 按层级世界变换计算 AABB（支持挂在骨骼下的部件）
  const xf0 = buildRestTransforms(asset);
  for (const part of asset.parts) {
    if (!part.addCollider) continue;
    const b = worldBoundsOfPart(part, xf0);
    asset.colliders.push({
      name: part.name,
      min: b.min,
      max: b.max,
      size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]],
      center: [(b.min[0] + b.max[0]) * 0.5, (b.min[1] + b.max[1]) * 0.5, (b.min[2] + b.max[2]) * 0.5],
    });
  }

  function computeGlobalBounds() {
    const xf = buildRestTransforms(asset);
    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];
    for (const part of asset.parts) {
      const b = worldBoundsOfPart(part, xf);
      for (let k = 0; k < 3; k++) {
        if (b.min[k] < min[k]) min[k] = b.min[k];
        if (b.max[k] > max[k]) max[k] = b.max[k];
      }
    }
    if (!Number.isFinite(min[0])) { min = [0, 0, 0]; max = [0, 0, 0]; }
    return {
      type: 'AABB',
      min,
      max,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
      center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5],
    };
  }

  asset.collider = computeGlobalBounds();

  // 一键整机贴地修正（确保进 Unity/Godot 脚底或地基严丝合缝贴在 Y=0）
  if (asset.autoGround && Math.abs(asset.collider.min[1]) > 1e-4) {
    const dy = -asset.collider.min[1];
    for (const b of asset.bones) {
      if (!b.parent) b.pos[1] += dy;
    }
    for (const p of asset.parts) {
      if (!p.parent) {
        if (p.pivot[0] || p.pivot[1] || p.pivot[2]) {
          p.pivot[1] += dy;
        } else {
          for (const lm of p.lodMeshes) lm.translate(0, dy, 0);
        }
      }
    }
    // 挂点是相对父节点的局部坐标：只有挂在资产根上的才需要平移
    for (const s of asset.sockets) {
      if (!s.parent) s.pos[1] += dy;
    }
    for (const c of asset.colliders) {
      c.center[1] += dy;
      c.min[1] += dy;
      c.max[1] += dy;
    }
    asset.collider = computeGlobalBounds();
  }

  // 动画片段循环规划：保证同一片段内所有轨道整周期闭合，引擎里无缝循环
  const clipNames = [...new Set(asset.animations.map(a => a.name))];
  for (const clip of clipNames) {
    const tracks = asset.animations.filter(a => a.name === clip);
    const plan = planLoopDuration(tracks.map(t => t.period));
    if (plan.adjusted) {
      const before = tracks.map(t => t.period);
      tracks.forEach((t, i) => { t.period = plan.periods[i]; });
      asset.warnings.push(
        `动画 "${clip}": 各轨周期 [${before.join(', ')}] 无法在同一片段内整周期闭合，` +
        `已微调为 [${plan.periods.map(p => p.toFixed(3)).join(', ')}]（最大偏差 ${plan.maxErrPct.toFixed(1)}%），片段时长 ${plan.duration.toFixed(3)}s`
      );
    }
    asset.animClips.push({ name: clip, duration: plan.duration });
  }

  const rawPartCount = asset.parts.length;

  // 按材质静态合批（独游 DrawCall 骤降神器）
  if (asset.autoBatch) {
    asset = batchStaticParts(asset);
  }

  // 全资产自动烘焙几何曲率边缘磨损 + 缝隙 AO 到顶点色 COLOR_0
  for (const part of asset.parts) {
    for (const lm of part.lodMeshes) {
      lm.bakeAO(null, 0.24, 0.34);
    }
  }

  // 统计基础面数（不含描边网格）
  const lodTris = asset.lodRatios.map(() => 0);
  const lodVerts = asset.lodRatios.map(() => 0);
  const materialsUsed = new Set();
  for (const part of asset.parts) {
    materialsUsed.add(part.mesh.material);
    part.lodMeshes.forEach((lm, li) => {
      lodTris[li] += lm.triangleCount;
      lodVerts[li] += lm.positions.length;
    });
  }

  // 如果启用二次元反面描边，生成描边网格（导出 GLB 时引擎无需手写描边 Shader 也能自带黑边）
  if (asset.outline) {
    asset = applyCelOutline(asset, asset.outlineWidth);
  }

  // 真实导出口径：描边网格同样是独立的 DrawCall 与三角面
  let exportedTris = 0;
  for (const part of asset.parts) exportedTris += part.lodMeshes[0].triangleCount;
  const outlineDrawCalls = asset.parts.filter(p => p.isOutline).length;

  if (!asset.bodyType) asset.bodyType = asset.bones.length > 0 ? 'character' : 'static';

  const animClips = asset.animClips.map(c => c.name);
  asset.stats = {
    ...asset.stats,
    compileMs: Number((performance.now() - t0).toFixed(2)),
    partCount: asset.parts.length,
    drawCallsBeforeBatch: asset.stats.drawCallsBeforeBatch ?? rawPartCount,
    drawCallsAfterBatch: asset.stats.drawCallsAfterBatch ?? rawPartCount,
    drawCallSavedPct: asset.stats.drawCallSavedPct ?? 0,
    drawCallsExported: asset.parts.length,
    outlineDrawCalls,
    trianglesExported: exportedTris,
    materialCount: materialsUsed.size,
    materials: [...materialsUsed],
    socketCount: asset.sockets.length,
    boneCount: asset.bones.length,
    animationCount: asset.animations.length,
    animationClips: animClips,
    colliderCount: asset.colliders.length || 1,
    lodTriangles: lodTris,
    lodVertices: lodVerts,
    bounds: asset.collider,
    style: asset.style,
    outline: asset.outline,
    autoBatch: asset.autoBatch,
    bodyType: asset.bodyType,
  };

  // 运行独游资产红绿灯性能体检
  asset.lint = lintGameAsset(asset);
  return asset;
}

function worldBoundsOfPart(part, xf) {
  const w = xf.get(part.name);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const R = w.R, t = w.t;
  for (const p of part.mesh.positions) {
    const x = R[0] * p[0] + R[1] * p[1] + R[2] * p[2] + t[0];
    const y = R[3] * p[0] + R[4] * p[1] + R[5] * p[2] + t[1];
    const z = R[6] * p[0] + R[7] * p[1] + R[8] * p[2] + t[2];
    if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
    if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
    if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
  }
  if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

// 层级引用校验：父节点、动画目标、挂点父节点必须真实存在；名字不得冲突；不得成环
function validateReferences(asset) {
  if (asset.parts.length === 0) {
    throw new Error('脚本中没有任何部件（写法: name = box(1, 1, 1) | mat("gunmetal")）');
  }
  const boneNames = new Set();
  for (const b of asset.bones) {
    if (boneNames.has(b.name)) throw new Error(`骨骼名 "${b.name}" 重复`);
    boneNames.add(b.name);
  }
  const partNames = new Set(asset.parts.map(p => p.name));
  for (const n of partNames) {
    if (boneNames.has(n)) throw new Error(`名字 "${n}" 同时被用作骨骼和部件，请改名`);
  }
  for (const n of [...boneNames, ...partNames]) {
    if (n === asset.name) throw new Error(`名字 "${n}" 与资产名相同，请改名`);
  }
  const list = (set) => [...set].slice(0, 30).join(', ') || '（无）';
  const nodeNames = new Set([...boneNames, ...partNames]);

  for (const b of asset.bones) {
    if (b.parent && !boneNames.has(b.parent)) {
      throw new Error(`骨骼 "${b.name}" 的 parent "${b.parent}" 不存在。可用骨骼: ${list(boneNames)}`);
    }
  }
  for (const p of asset.parts) {
    if (p.parent && !nodeNames.has(p.parent)) {
      throw new Error(`部件 "${p.name}" 的 parent("${p.parent}") 不存在。可用骨骼/部件: ${list(nodeNames)}`);
    }
    if (p.parent === p.name) throw new Error(`部件 "${p.name}" 不能以自己为父节点`);
  }
  const socketNames = new Set();
  for (const s of asset.sockets) {
    if (socketNames.has(s.name)) throw new Error(`挂点名 "${s.name}" 重复`);
    socketNames.add(s.name);
    if (s.parent && !nodeNames.has(s.parent)) {
      throw new Error(`挂点 "${s.name}" 的 parent "${s.parent}" 不存在。可用骨骼/部件: ${list(nodeNames)}`);
    }
  }
  const colNames = new Set();
  for (const c of asset.colliders) {
    if (colNames.has(c.name)) throw new Error(`碰撞体名 "${c.name}" 重复`);
    colNames.add(c.name);
  }
  for (const a of asset.animations) {
    if (!nodeNames.has(a.target)) {
      throw new Error(`动画 "${a.name}" 的 target "${a.target}" 不存在。可用骨骼/部件: ${list(nodeNames)}`);
    }
  }
  // 成环检测
  const xf = buildRestTransforms(asset);
  for (const n of nodeNames) xf.get(n);
}
