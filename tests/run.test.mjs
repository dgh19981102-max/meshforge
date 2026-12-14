// MeshForge 回归测试（零依赖，Node 内置 node:test）：npm test
// 覆盖：原语绕序/水密、CSG 水密、DSL 严格模式、GLB 动画与材质、引擎包坐标与转义、MCP 协议与安全边界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createBox, createCylinder, createSphere, createTorus, createLathe, createExtrude, createSweep, createRoundedBox,
} from '../src/mesh.mjs';
import { compileGamePipe } from '../src/dsl.mjs';
import { exportGLB } from '../src/glb.mjs';
import { linearToSrgb } from '../src/pbr.mjs';
import { generateUnityPrefabScript, generateGodotTscn } from '../src/indie.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readExample = (f) => fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8');

// 按位置焊接后统计拓扑：开放边、非流形边、绕序冲突边
function topology(m) {
  const key = (p) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)},${Math.round(p[2] * 1e5)}`;
  const ids = new Map();
  const id = (p) => { const k = key(p); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k); };
  const edges = new Map();
  for (let t = 0; t < m.indices.length; t += 3) {
    const v = [0, 1, 2].map(j => id(m.positions[m.indices[t + j]]));
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      const ek = a < b ? `${a}_${b}` : `${b}_${a}`;
      const e = edges.get(ek) || { n: 0, dir: 0 };
      e.n++; e.dir += a < b ? 1 : -1;
      edges.set(ek, e);
    }
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (const e of edges.values()) {
    if (e.n === 1) open++;
    else if (e.n > 2) nonManifold++;
    else if (e.dir !== 0) flipped++;
  }
  return { open, nonManifold, flipped, volume: m.signedVolume() };
}

function assertClosedOutward(name, m) {
  const t = topology(m);
  assert.equal(t.open, 0, `${name}: 存在 ${t.open} 条开放边`);
  assert.equal(t.nonManifold, 0, `${name}: 存在 ${t.nonManifold} 条非流形边`);
  assert.equal(t.flipped, 0, `${name}: 存在 ${t.flipped} 条绕序冲突边`);
  assert.ok(t.volume > 0, `${name}: 有向体积 ${t.volume} <= 0（内外翻转）`);
}

test('所有原语封闭且绕序朝外', () => {
  assertClosedOutward('box', createBox(1, 1, 1, 0));
  assertClosedOutward('box_bevel', createBox(1, 1, 1, 0.1));
  assertClosedOutward('cylinder', createCylinder(0.5, 0.5, 1, 16));
  assertClosedOutward('cone', createCylinder(0, 0.5, 1, 16));
  assertClosedOutward('sphere', createSphere(0.5, 16, 12));
  assertClosedOutward('torus', createTorus(0.5, 0.12, 24, 10));
  assertClosedOutward('lathe_up', createLathe([[0.3, 0], [0.3, 0.5], [0.2, 1]], 16));
  assertClosedOutward('lathe_down', createLathe([[0.2, 1], [0.3, 0.5], [0.3, 0]], 16));
  assertClosedOutward('extrude', createExtrude([[0, 0], [1, 0], [1, 1], [0.5, 0.3], [0, 1]], 0.2, 0.05));
  assertClosedOutward('sweep', createSweep([[0, 0, 0], [0, 1, 0], [1, 2, 0.5]], [0.1, 0.06, 0.04], 12, 6, true));
  assertClosedOutward('rbox', createRoundedBox(1, 1, 1, 0.12, 3));
});

test('CSG 结果水密（无 T 型接缝），高面数操作数不再漏切', () => {
  const a = createBox(2, 2, 2, 0); a.booleanOp(createCylinder(0.5, 0.5, 3, 16), 'subtract');
  assertClosedOutward('box-cyl', a);
  const b = createBox(2, 2, 2, 0); b.booleanOp(createSphere(0.8, 24, 16).translate(0.6, 0.6, 0.6), 'subtract');
  assertClosedOutward('box-sphere', b);
  // 体积校验：被挖掉的部分必须真的被挖掉（旧版 BSP 深度兜底会静默漏切）
  assert.ok(b.signedVolume() < 7.2 && b.signedVolume() > 6.2, `box-sphere 体积异常: ${b.signedVolume()}`);
  const c = createSphere(0.6, 16, 12); c.booleanOp(createCylinder(0.3, 0.3, 2, 12), 'union');
  assertClosedOutward('sphere∪cyl', c);
  const d = createBox(1, 1, 1, 0); d.booleanOp(createSphere(0.65, 20, 14), 'intersect');
  assertClosedOutward('box∩sphere', d);
  assert.equal(b.colors.length, b.positions.length, 'booleanOp 后 colors 与 positions 长度必须一致');
});

test('DSL：表达式与变量正确求值', () => {
  const a = compileGamePipe('asset("t")\nlet h = 0.5\np = box(1, 1, 1) | move(0, h * 2 - 0.25, -h)');
  const b = a.parts[0].mesh.getBounds();
  assert.ok(Math.abs(b.center[1] - 0.75) < 1e-9);
  assert.ok(Math.abs(b.center[2] + 0.5) < 1e-9);
  const c = compileGamePipe('asset("t")\np = cyl(0.1, 0.2, 1)');
  const cb = c.parts[0].mesh.getBounds();
  assert.ok(Math.abs(cb.size[1] - 1) < 1e-9, 'cyl 三参数应解释为 (rTop, rBot, h)');
});

test('DSL：含糊写法一律报错，不再静默产出坏数据', () => {
  const bad = {
    '未定义变量': 'asset("t")\np = box(W, 1, 1)',
    '参数名拼错': 'asset("t")\np = box(1, 1, 1, bevl=0.2)',
    '未知修改器': 'asset("t")\np = box(1, 1, 1) | moove(0, 1, 0)',
    '父节点不存在': 'asset("t")\nbone("arm")\np = box(1, 1, 1) | parent("arn")',
    '动画目标不存在': 'asset("t")\nbone("arm")\np = box(1, 1, 1) | parent("arm")\nanim("idle", target="arn")',
    '动画属性非法': 'asset("t")\nbone("arm")\np = box(1, 1, 1) | parent("arm")\nanim("idle", target="arm", prop="rotation_x")',
    '面数超限': 'asset("t")\np = box(1, 1, 1) | array(100000, 1, 0, 0)',
    '段数超限': 'asset("t")\np = sphere(1, 4000, 4000)',
    '资产名注入': `asset('pwn"); System.Diagnostics.Process.Start("calc.exe"); //')\np = box(1, 1, 1)`,
    '路径穿越': 'asset("../../evil")\np = box(1, 1, 1)',
    '没有部件': 'asset("t")',
    '除以零': 'asset("t")\np = box(1, 1 / 0, 1)',
    '名字冲突': 'asset("t")\nbone("p")\np = box(1, 1, 1)',
  };
  for (const [label, src] of Object.entries(bad)) {
    assert.throws(() => compileGamePipe(src), Error, `应当报错: ${label}`);
  }
});

test('GLB：动画无重复目标、片段内整周期、旋转叠加静止姿态', () => {
  const asset = compileGamePipe(readExample('indie_knight.gf'));
  const g = parseGLB(exportGLB(asset));
  for (const an of g.animations) {
    const seen = new Set();
    const durations = new Set();
    for (const ch of an.channels) {
      const k = `${ch.target.node}/${ch.target.path}`;
      assert.ok(!seen.has(k), `动画 ${an.name} 存在重复目标 ${k}`);
      seen.add(k);
      durations.add(g.accessors[an.samplers[ch.sampler].input].max[0].toFixed(4));
    }
    assert.equal(durations.size, 1, `动画 ${an.name} 各通道时长不一致: ${[...durations]}`);
  }
  // 静止旋转保留：给骨骼设置 rot 后，动画首帧应接近静止姿态而非单位旋转
  const a2 = compileGamePipe('asset("t")\nbone("b", rot=[0, 0, 90])\np = box(1, 1, 1) | parent("b")\nanim("idle", target="b", prop="rot_x", amp=10, period=1)');
  const g2 = parseGLBWithBin(exportGLB(a2));
  const ch = g2.json.animations[0].channels[0];
  const q0 = readFloats(g2, g2.json.animations[0].samplers[ch.sampler].output).slice(0, 4);
  assert.ok(Math.abs(q0[2]) > 0.6, `首帧四元数应保留绕 Z 90° 的静止旋转，实际 ${q0}`);
});

test('GLB：描边材质 unlit、LOD 文件带贴图、贴图按 sRGB 编码', () => {
  const asset = compileGamePipe(readExample('indie_knight.gf'));
  const g = parseGLB(exportGLB(asset));
  const outline = g.materials.find(m => m.name === 'cel_outline');
  assert.ok(outline && outline.extensions && outline.extensions.KHR_materials_unlit, '描边材质必须使用 KHR_materials_unlit');
  assert.ok(g.extensionsUsed.includes('KHR_materials_unlit'));
  const lod1 = parseGLB(exportGLB(asset, { lodIndex: 1 }));
  assert.ok(lod1.materials.filter(m => m.name !== 'cel_outline').every(m => m.pbrMetallicRoughness.baseColorTexture), 'LOD1 材质应与 LOD0 一样带贴图');
  assert.ok(Math.abs(linearToSrgb(0.18) - 0.4613) < 0.002, '线性 0.18 应编码为 sRGB ≈ 0.461');
});

test('引擎包：Unity 碰撞体 X 取反、字符串全部安全转义、挂点不再在根节点重复创建', () => {
  const asset = compileGamePipe('asset("t", body="static")\np = box(1, 1, 1)\ncollider("c", center=[1.5, 0.5, 0.25], size=[1, 1, 1])\nsocket("s", [0.3, 0, 0])');
  const cs = generateUnityPrefabScript(asset, 't.glb');
  assert.ok(cs.includes('new Vector3(-1.5f, 0.5f, 0.25f)'), 'Unity 碰撞体中心 X 必须取反');
  assert.ok(!cs.includes('CreateSocket'), '挂点应复用 GLB 内的 SOCKET 节点');
  const tscn = generateGodotTscn(asset, 't.glb');
  assert.ok(tscn.includes('type="StaticBody3D"') && !tscn.includes('Marker3D'));
  // 即便绕过 DSL 校验直接传入恶意名字，生成的 C# 也必须保持字符串闭合
  const evil = { ...asset, name: 'a"); Evil(); //' };
  const cs2 = generateUnityPrefabScript(evil, 'x.glb');
  assert.ok(cs2.includes('@"a""); Evil(); //"'), 'C# 字符串必须使用逐字字符串并转义引号');
  const knight = compileGamePipe(readExample('indie_knight.gf'));
  assert.ok(generateGodotTscn(knight, 'k.glb').includes('CharacterBody3D'), '有骨骼的角色默认应为 CharacterBody3D');
  assert.ok(generateGodotTscn(knight, 'k.glb').includes('LOOP_LINEAR'), '带动画的资产应附带循环脚本');
});

test('MCP：ping、路径白名单、超时终止且主循环始终可响应', { timeout: 60000 }, async () => {
  const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'meshforge-mcp-'));
  const proc = spawn(process.execPath, [path.join(ROOT, 'bin', 'meshforge.mjs'), 'mcp'], {
    env: { ...process.env, MESHFORGE_OUTPUT_ROOTS: outRoot, MESHFORGE_TIMEOUT_MS: '1500' },
  });
  const responses = new Map();
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (line.trim()) { const msg = JSON.parse(line); responses.set(msg.id, msg); }
    }
  });
  const send = (o) => proc.stdin.write(JSON.stringify(o) + '\n');
  const waitFor = (id, ms = 20000) => new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (responses.has(id)) { clearInterval(iv); resolve(responses.get(id)); }
      else if (Date.now() - t0 > ms) { clearInterval(iv); reject(new Error(`等待 id=${id} 超时`)); }
    }, 20);
  });
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    assert.equal((await waitFor(1)).result.protocolVersion, '2025-06-18');
    send({ jsonrpc: '2.0', id: 2, method: 'ping' });
    assert.deepEqual((await waitFor(2)).result, {});
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope', arguments: {} } });
    assert.equal((await waitFor(3)).error.code, -32602);
    // 写到输出根目录之外必须被拒绝
    const outside = path.join(os.tmpdir(), 'meshforge-outside-test.glb');
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'forge_build', arguments: { code: 'asset("t")\np = box(1,1,1)', outGlbPath: outside, returnImage: false } } });
    const r4 = await waitFor(4);
    assert.equal(r4.result.isError, true);
    assert.ok(!fs.existsSync(outside));
    // 正常构建写到白名单目录
    send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'forge_build', arguments: { code: 'asset("t")\np = box(1,1,1)', outGlbPath: 'ok/t.glb', returnImage: false } } });
    const r5 = await waitFor(5);
    assert.ok(!r5.result.isError, JSON.stringify(r5.result));
    assert.ok(fs.existsSync(path.join(outRoot, 'ok', 't.glb')) && fs.existsSync(path.join(outRoot, 'ok', 't.tscn')));
    // 重任务（在面数上限内，但耗时远超 1.5s）：主循环仍能立刻响应 ping，任务按超时被终止
    send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'forge_build', arguments: { code: 'asset("t")\na = sphere(1, 250, 250)\nb = sphere(1, 250, 250) | move(3, 0, 0)\nc = sphere(1, 250, 250) | move(6, 0, 0)\nd = sphere(1, 250, 250) | move(9, 0, 0)', returnImage: false } } });
    send({ jsonrpc: '2.0', id: 7, method: 'ping' });
    const t0 = Date.now();
    await waitFor(7, 2000);
    assert.ok(Date.now() - t0 < 2000, '重任务期间 ping 必须及时响应');
    const r6 = await waitFor(6, 30000);
    assert.equal(r6.result.isError, true);
    assert.match(r6.result.content[0].text, /超时/);
    // 超限脚本在编译期直接被预算拦截
    send({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'forge_build', arguments: { code: 'asset("t")\na = sphere(1, 256, 256) | smooth_subdiv(1)', returnImage: false } } });
    const r8 = await waitFor(8, 20000);
    assert.equal(r8.result.isError, true);
    assert.match(r8.result.content[0].text, /上限/);
  } finally {
    proc.kill();
    fs.rmSync(outRoot, { recursive: true, force: true });
  }
});

// ===== GLB 解析辅助 =====
function parseGLBWithBin(buf) {
  const len = buf.readUInt32LE(12);
  return { json: JSON.parse(buf.slice(20, 20 + len).toString('utf8')), bin: buf.slice(28 + len) };
}
function parseGLB(buf) { return parseGLBWithBin(buf).json; }
function readFloats(g, accIdx) {
  const a = g.json.accessors[accIdx];
  const bv = g.json.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const start = g.bin.byteOffset + bv.byteOffset;
  return Array.from(new Float32Array(g.bin.buffer.slice(start, start + a.count * n * 4)));
}
