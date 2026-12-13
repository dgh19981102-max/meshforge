// MeshForge v2 GamePipe 语义建模管道语言解析器与执行器（独游专项增强版）
// 新增：递归嵌套 3D CSG 布尔(cut/union/intersect)、噪波起伏(noise)、一键贴地(ground)、
// 复合碰撞体(collider)、美术风格主题(style)、按材质静态合批(batch)、性能红绿灯体检(lint)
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
import { ART_STYLES, batchStaticParts, applyCelOutline, lintGameAsset } from './indie.mjs';

function splitTopLevel(str, sep = ',') {
  const out = [];
  let depthParen = 0, depthBracket = 0;
  let inStr = null;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (ch === inStr && str[i - 1] !== '\\') inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === sep && depthParen === 0 && depthBracket === 0) {
      out.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail.length > 0) out.push(tail);
  return out;
}

function findTopLevelChar(str, target) {
  let dp = 0, db = 0, inStr = null;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inStr) { if (ch === inStr) inStr = null; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '(') dp++;
    else if (ch === ')') dp--;
    else if (ch === '[') db++;
    else if (ch === ']') db--;
    else if (ch === target && dp === 0 && db === 0) return i;
  }
  return -1;
}

function parseValue(raw, vars = {}) {
  const s = raw.trim();
  if (!s) return undefined;
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map(item => parseValue(item, vars));
  }
  if (s.startsWith('(') && s.endsWith(')')) {
    const inner = s.slice(1, -1).trim();
    const parts = splitTopLevel(inner, ',');
    if (parts.length > 1) return parts.map(item => parseValue(item, vars));
    return parseValue(inner, vars);
  }
  if (Object.prototype.hasOwnProperty.call(vars, s)) {
    return vars[s];
  }
  const num = Number(s);
  if (!Number.isNaN(num)) return num;
  return s;
}

function parseCall(expr, vars, rawArgsOnly = false) {
  const idx = expr.indexOf('(');
  if (idx === -1 || !expr.endsWith(')')) {
    throw new Error(`语法错误，期望函数调用: "${expr}"`);
  }
  const name = expr.slice(0, idx).trim();
  const argStr = expr.slice(idx + 1, -1).trim();
  if (rawArgsOnly) {
    return { name, rawArgStr: argStr };
  }
  const posArgs = [];
  const kwArgs = {};
  if (argStr.length > 0) {
    for (const part of splitTopLevel(argStr, ',')) {
      const eqIdx = findTopLevelChar(part, '=');
      if (eqIdx !== -1) {
        const k = part.slice(0, eqIdx).trim();
        const v = parseValue(part.slice(eqIdx + 1), vars);
        kwArgs[k] = v;
      } else {
        posArgs.push(parseValue(part, vars));
      }
    }
  }
  return { name, posArgs, kwArgs };
}

function createPrimitive(name, args, kw) {
  switch (name) {
    case 'box': {
      const w = args[0] ?? kw.w ?? 1;
      const h = args[1] ?? kw.h ?? 1;
      const d = args[2] ?? kw.d ?? 1;
      const bevel = args[3] ?? kw.bevel ?? 0;
      return createBox(w, h, d, bevel);
    }
    case 'cyl':
    case 'cylinder': {
      if (args.length === 2) return createCylinder(args[0], args[0], args[1], kw.seg ?? 16);
      if (args.length === 3 && kw.rBot === undefined) return createCylinder(args[0], args[0], args[1], args[2]);
      const rTop = args[0] ?? kw.rTop ?? kw.r ?? 0.5;
      const rBot = args[1] ?? kw.rBot ?? rTop;
      const h = args[2] ?? kw.h ?? 1;
      const seg = args[3] ?? kw.seg ?? 16;
      return createCylinder(rTop, rBot, h, seg);
    }
    case 'cone': {
      const r = args[0] ?? kw.r ?? 0.5;
      const h = args[1] ?? kw.h ?? 1;
      const seg = args[2] ?? kw.seg ?? 16;
      return createCylinder(0, r, h, seg);
    }
    case 'sphere': {
      const r = args[0] ?? kw.r ?? 0.5;
      const su = args[1] ?? kw.segU ?? 16;
      const sv = args[2] ?? kw.segV ?? 12;
      return createSphere(r, su, sv);
    }
    case 'torus': {
      const maj = args[0] ?? kw.major ?? 0.5;
      const min = args[1] ?? kw.minor ?? 0.12;
      const sMaj = args[2] ?? kw.segMajor ?? 24;
      const sMin = args[3] ?? kw.segMinor ?? 10;
      return createTorus(maj, min, sMaj, sMin);
    }
    case 'lathe': {
      const pts = args[0] ?? kw.points ?? [];
      const seg = args[1] ?? kw.seg ?? 18;
      return createLathe(pts, seg);
    }
    case 'extrude': {
      const pts = args[0] ?? kw.points ?? [];
      const depth = args[1] ?? kw.depth ?? 0.2;
      const bevel = args[2] ?? kw.bevel ?? 0;
      return createExtrude(pts, depth, bevel);
    }
    case 'sweep': {
      const pts = args[0] ?? kw.points ?? [];
      const radius = args[1] ?? kw.radius ?? 0.05;
      const seg = args[2] ?? kw.seg ?? 12;
      const subdiv = args[3] ?? kw.subdiv ?? 6;
      const cap = kw.cap !== false;
      return createSweep(pts, radius, seg, subdiv, cap);
    }
    case 'rbox': {
      const w = args[0] ?? kw.w ?? 1;
      const h = args[1] ?? kw.h ?? 1;
      const d = args[2] ?? kw.d ?? 1;
      const r = args[3] ?? kw.r ?? kw.radius ?? 0.12;
      const seg = args[4] ?? kw.seg ?? 3;
      return createRoundedBox(w, h, d, r, seg);
    }
    default:
      throw new Error(`未知原语: "${name}"`);
  }
}

// 递归求值网格管道表达式（支持在 cut(...) / union(...) / intersect(...) 中任意嵌套子管道！）
function evalMeshPipeline(exprStr, vars, meta = { parent: null, pivot: null, addCollider: false, noOutline: false }) {
  const stages = splitTopLevel(exprStr, '|');
  if (stages.length === 0) throw new Error('网格管道为空');

  const first = parseCall(stages[0], vars);
  const mesh = createPrimitive(first.name, first.posArgs, first.kwArgs);

  for (let i = 1; i < stages.length; i++) {
    const stage = stages[i];
    const fnName = stage.slice(0, stage.indexOf('(')).trim();

    // 布尔 CSG 运算：参数为嵌套网格管道表达式
    if (fnName === 'cut' || fnName === 'union' || fnName === 'intersect') {
      const { rawArgStr } = parseCall(stage, vars, true);
      const otherMesh = evalMeshPipeline(rawArgStr, vars);
      const opMap = { cut: 'subtract', union: 'union', intersect: 'intersect' };
      mesh.booleanOp(otherMesh, opMap[fnName]);
      continue;
    }

    const op = parseCall(stage, vars);
    applyModifier(mesh, meta, op.name, op.posArgs, op.kwArgs);
  }
  return mesh;
}

function applyModifier(mesh, meta, name, args, kw) {
  switch (name) {
    case 'move':
    case 'pos':
      mesh.translate(args[0] ?? kw.x ?? 0, args[1] ?? kw.y ?? 0, args[2] ?? kw.z ?? 0);
      break;
    case 'rot':
    case 'rotate':
      mesh.rotate(args[0] ?? kw.x ?? 0, args[1] ?? kw.y ?? 0, args[2] ?? kw.z ?? 0);
      break;
    case 'scale':
      mesh.scale(args[0] ?? kw.x ?? 1, args[1] ?? kw.y ?? args[0] ?? 1, args[2] ?? kw.z ?? args[0] ?? 1);
      break;
    case 'mirror':
      mesh.mirror(args[0] ?? kw.axis ?? 'x');
      break;
    case 'array':
      mesh.array(args[0] ?? kw.count ?? 2, args[1] ?? kw.dx ?? 0, args[2] ?? kw.dy ?? 0, args[3] ?? kw.dz ?? 0);
      break;
    case 'radial':
      mesh.radial(args[0] ?? kw.count ?? 6, args[1] ?? kw.axis ?? 'z', args[2] ?? kw.radius ?? 0);
      break;
    case 'taper':
      mesh.taper(args[0] ?? kw.axis ?? 'y', args[1] ?? kw.factor ?? 0.5);
      break;
    case 'twist':
      mesh.twist(args[0] ?? kw.axis ?? 'y', args[1] ?? kw.angle ?? 90);
      break;
    case 'shear':
      mesh.shear(args[0] ?? kw.axis ?? 'x', args[1] ?? kw.by ?? 'y', args[2] ?? kw.amount ?? 0.2);
      break;
    case 'noise':
      mesh.displaceNoise(args[0] ?? kw.amp ?? 0.04, args[1] ?? kw.freq ?? 2.0, args[2] ?? kw.seed ?? 7);
      break;
    case 'subdiv':
      mesh.subdivideLinear();
      break;
    case 'smooth_subdiv':
    case 'subsurf':
      mesh.smoothSubdiv(args[0] ?? kw.levels ?? 1);
      break;
    case 'ground':
      mesh.ground(args[0] ?? kw.y ?? 0);
      break;
    case 'smooth':
      mesh.recomputeNormals(args[0] ?? kw.angle ?? 35);
      break;
    case 'uv':
      mesh.autoUV(args[0] ?? kw.scale ?? 1.0);
      break;
    case 'mat': {
      const mName = String(args[0] ?? kw.name ?? 'gunmetal');
      if (!MATERIAL_PRESETS[mName]) {
        throw new Error(`未知材质预设 "${mName}"，可用: ${Object.keys(MATERIAL_PRESETS).join(', ')}`);
      }
      mesh.material = mName;
      break;
    }
    case 'parent':
      meta.parent = String(args[0] ?? kw.name ?? '');
      break;
    case 'pivot':
      meta.pivot = [args[0] ?? 0, args[1] ?? 0, args[2] ?? 0];
      break;
    case 'collider':
      meta.addCollider = true;
      break;
    case 'no_outline':
      meta.noOutline = true;
      break;
    default:
      throw new Error(`未知管道修改器: "${name}"`);
  }
}

function preprocessStatements(source) {
  const rawLines = source.split(/\r?\n/);
  const cleaned = [];
  for (const line of rawLines) {
    let inStr = null;
    let cut = line.length;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inStr) { if (ch === inStr) inStr = null; continue; }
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
  let dp = 0, db = 0;
  for (const line of cleaned) {
    if (buf && (dp > 0 || db > 0 || line.startsWith('|'))) {
      buf += ' ' + line;
    } else {
      if (buf) stmts.push(buf);
      buf = line;
    }
    let inStr = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inStr) { if (ch === inStr) inStr = null; continue; }
      if (ch === '"' || ch === "'") { inStr = ch; continue; }
      if (ch === '(') dp++;
      else if (ch === ')') dp--;
      else if (ch === '[') db++;
      else if (ch === ']') db--;
    }
  }
  if (buf) stmts.push(buf);
  return stmts;
}

/**
 * 编译 GamePipe 脚本，支持 runtimeOverrides（来自 Studio 或 CLI 覆盖画风/合批/描边）
 */
export function compileGamePipe(source, runtimeOverrides = {}) {
  const t0 = performance.now();
  const stmts = preprocessStatements(source);

  let asset = {
    name: 'unnamed_asset',
    texSize: 128,
    lodRatios: [1.0, 0.52, 0.25],
    style: 'pbr_standard',
    autoGround: false,
    autoBatch: false,
    outline: false,
    outlineWidth: 0.015,
    budget: { platform: 'pc_indie' },
    parts: [],
    sockets: [],
    bones: [],
    animations: [],
    colliders: [],
    collider: null,
    vars: {},
    stats: {},
    lint: null,
  };

  for (let sIdx = 0; sIdx < stmts.length; sIdx++) {
    const stmt = stmts[sIdx];
    try {
      if (stmt.startsWith('asset(')) {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        if (posArgs[0] || kwArgs.name) asset.name = String(posArgs[0] ?? kwArgs.name);
        if (kwArgs.tex) asset.texSize = Number(kwArgs.tex);
        if (Array.isArray(kwArgs.lods)) asset.lodRatios = kwArgs.lods.map(Number);
        if (kwArgs.style) asset.style = String(kwArgs.style);
        if (kwArgs.ground !== undefined) asset.autoGround = Boolean(kwArgs.ground);
        if (kwArgs.batch !== undefined) asset.autoBatch = Boolean(kwArgs.batch);
        if (kwArgs.outline !== undefined) asset.outline = Boolean(kwArgs.outline);
        if (kwArgs.outlineWidth) asset.outlineWidth = Number(kwArgs.outlineWidth);
        if (kwArgs.platform) asset.budget.platform = String(kwArgs.platform);
        if (kwArgs.maxTris) asset.budget.maxTris = Number(kwArgs.maxTris);
        if (kwArgs.maxDrawCalls) asset.budget.maxDrawCalls = Number(kwArgs.maxDrawCalls);
        continue;
      }

      if (stmt.startsWith('socket(')) {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const name = String(posArgs[0] ?? kwArgs.name ?? `socket_${asset.sockets.length}`);
        const pos = Array.isArray(posArgs[1])
          ? posArgs[1]
          : (Array.isArray(kwArgs.pos) ? kwArgs.pos : [posArgs[1] ?? 0, posArgs[2] ?? 0, posArgs[3] ?? 0]);
        const rot = Array.isArray(kwArgs.rot) ? kwArgs.rot : [0, 0, 0];
        asset.sockets.push({ name, pos: [...pos], rot: [...rot], parent: kwArgs.parent ? String(kwArgs.parent) : null });
        continue;
      }

      if (stmt.startsWith('collider(')) {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const name = String(posArgs[0] ?? kwArgs.name ?? `col_${asset.colliders.length}`);
        const center = Array.isArray(kwArgs.center) ? [...kwArgs.center] : (Array.isArray(posArgs[1]) ? [...posArgs[1]] : [0, 0, 0]);
        const size = Array.isArray(kwArgs.size) ? [...kwArgs.size] : (Array.isArray(posArgs[2]) ? [...posArgs[2]] : [1, 1, 1]);
        asset.colliders.push({
          name,
          center,
          size,
          min: [center[0] - size[0] * 0.5, center[1] - size[1] * 0.5, center[2] - size[2] * 0.5],
          max: [center[0] + size[0] * 0.5, center[1] + size[1] * 0.5, center[2] + size[2] * 0.5],
        });
        continue;
      }

      if (stmt.startsWith('bone(')) {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        const name = String(posArgs[0] ?? kwArgs.name);
        const parent = kwArgs.parent ? String(kwArgs.parent) : null;
        const pos = Array.isArray(kwArgs.pos) ? [...kwArgs.pos] : [0, 0, 0];
        const rot = Array.isArray(kwArgs.rot) ? [...kwArgs.rot] : [0, 0, 0];
        asset.bones.push({ name, parent, pos, rot });
        continue;
      }

      if (stmt.startsWith('anim(')) {
        const { posArgs, kwArgs } = parseCall(stmt, asset.vars);
        asset.animations.push({
          name: String(posArgs[0] ?? kwArgs.name ?? 'idle'),
          target: String(kwArgs.target ?? posArgs[1] ?? ''),
          prop: String(kwArgs.prop ?? 'rot_y'),
          amp: Number(kwArgs.amp ?? 15),
          period: Number(kwArgs.period ?? 2.0),
          phase: Number(kwArgs.phase ?? 0),
          offset: Number(kwArgs.offset ?? 0),
        });
        continue;
      }

      if (stmt.startsWith('let ') || stmt.startsWith('const ')) {
        const body = stmt.replace(/^(let|const)\s+/, '');
        const eq = findTopLevelChar(body, '=');
        if (eq === -1) throw new Error('变量声明缺少 "="');
        asset.vars[body.slice(0, eq).trim()] = parseValue(body.slice(eq + 1), asset.vars);
        continue;
      }

      const eqIdx = findTopLevelChar(stmt, '=');
      if (eqIdx === -1) throw new Error(`无法识别的语句: "${stmt}"`);
      const partName = stmt.slice(0, eqIdx).trim();
      const rhs = stmt.slice(eqIdx + 1).trim();

      const meta = { parent: null, pivot: null, addCollider: false, noOutline: false };
      const mesh = evalMeshPipeline(rhs, asset.vars, meta);

      if (meta.pivot) {
        mesh.translate(-meta.pivot[0], -meta.pivot[1], -meta.pivot[2]);
      }

      if (meta.addCollider) {
        const b = mesh.getBounds();
        const pv = meta.pivot || [0, 0, 0];
        const min = [b.min[0] + pv[0], b.min[1] + pv[1], b.min[2] + pv[2]];
        const max = [b.max[0] + pv[0], b.max[1] + pv[1], b.max[2] + pv[2]];
        asset.colliders.push({
          name: partName,
          min,
          max,
          size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
          center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5],
        });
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
      });
    } catch (err) {
      throw new Error(`第 ${sIdx + 1} 条语句执行失败: ${err.message}\n  > ${stmt}`);
    }
  }

  // 应用运行时覆盖（来自 Studio 下拉框或 CLI 开关）
  if (runtimeOverrides.style) asset.style = runtimeOverrides.style;
  if (runtimeOverrides.batch !== undefined) asset.autoBatch = Boolean(runtimeOverrides.batch);
  if (runtimeOverrides.outline !== undefined) asset.outline = Boolean(runtimeOverrides.outline);

  const stylePreset = ART_STYLES[asset.style] || ART_STYLES.pbr_standard;
  if (runtimeOverrides.outline === undefined && stylePreset.outline) {
    asset.outline = true;
    asset.outlineWidth = stylePreset.outlineWidth;
  }

  // 计算整机世界包围盒（考虑骨骼世界位置）
  const boneMap = new Map(asset.bones.map(b => [b.name, b]));
  const getBoneWorldPos = (bName) => {
    let ox = 0, oy = 0, oz = 0, cur = bName, guard = 0;
    while (cur && boneMap.has(cur) && guard++ < 16) {
      const bn = boneMap.get(cur);
      ox += bn.pos[0]; oy += bn.pos[1]; oz += bn.pos[2];
      cur = bn.parent;
    }
    return [ox, oy, oz];
  };

  function computeGlobalBounds() {
    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];
    for (const part of asset.parts) {
      const b = part.mesh.getBounds();
      const bw = getBoneWorldPos(part.parent);
      const ox = part.pivot[0] + bw[0], oy = part.pivot[1] + bw[1], oz = part.pivot[2] + bw[2];
      for (let k = 0; k < 3; k++) {
        const off = k === 0 ? ox : k === 1 ? oy : oz;
        if (b.min[k] + off < min[k]) min[k] = b.min[k] + off;
        if (b.max[k] + off > max[k]) max[k] = b.max[k] + off;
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
      if (!b.parent || b.parent === 'root') b.pos[1] += dy;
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

  const rawPartCount = asset.parts.length;

  // 按材质静态合批（独游 DrawCall 骤降神器）
  if (asset.autoBatch) {
    asset = batchStaticParts(asset);
  }

  // 全资产自动烘焙几何曲率边缘磨损 + 缝隙 AO 到顶点色 COLOR_0（毫秒级提升次世代立体质感）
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

  // 如果启用二次元反面描边，生成描边网格（导出 GLB 时引擎无需手写描边 Shader 也能自带黑边！）
  if (asset.outline) {
    asset = applyCelOutline(asset, asset.outlineWidth);
  }

  const animClips = [...new Set(asset.animations.map(a => a.name))];
  asset.stats = {
    ...asset.stats,
    compileMs: Number((performance.now() - t0).toFixed(2)),
    partCount: asset.parts.length,
    drawCallsBeforeBatch: asset.stats.drawCallsBeforeBatch ?? rawPartCount,
    drawCallsAfterBatch: asset.stats.drawCallsAfterBatch ?? rawPartCount,
    drawCallSavedPct: asset.stats.drawCallSavedPct ?? 0,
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
  };

  // 运行独游资产红绿灯性能体检
  asset.lint = lintGameAsset(asset);
  return asset;
}
