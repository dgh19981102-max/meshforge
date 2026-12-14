// MeshForge 原生 MCP Server（Model Context Protocol over stdio JSON-RPC 2.0）
// - 计算在 worker 线程中执行：带超时、内存上限与取消（notifications/cancelled），主循环始终能响应 ping
// - 写入路径限定在输出根目录内（默认 <项目>/output，可用 MESHFORGE_OUTPUT_ROOTS 配置多个，以系统路径分隔符分隔）
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { MATERIAL_PRESETS } from './pbr.mjs';
import { ART_STYLES, BODY_TYPES } from './indie.mjs';
import { LIMITS } from './dsl.mjs';
import { VERSION } from './version.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const IS_NPX_OR_PKG = /[\\/]node_modules[\\/]|[\\/]_npx[\\/]/.test(PROJECT_ROOT);
const DEFAULT_OUTPUT_DIR = IS_NPX_OR_PKG ? path.join(process.cwd(), 'output') : path.join(PROJECT_ROOT, 'output');
const WORKER_URL = new URL('./build-worker.mjs', import.meta.url);
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const TIMEOUT_MS = Number(process.env.MESHFORGE_TIMEOUT_MS) || 30000;
const WORKER_MEM_MB = Number(process.env.MESHFORGE_WORKER_MEM_MB) || 1024;

function outputRoots() {
  const env = process.env.MESHFORGE_OUTPUT_ROOTS;
  const roots = env ? env.split(path.delimiter).filter(Boolean) : [DEFAULT_OUTPUT_DIR];
  return roots.map(r => path.resolve(r));
}

// 相对路径基于第一个输出根目录解析；绝对路径必须落在某个输出根目录之内
function resolveOutPath(p, ext) {
  if (typeof p !== 'string' || !p.trim()) throw new Error('输出路径必须是非空字符串');
  const roots = outputRoots();
  const full = path.isAbsolute(p) ? path.resolve(p) : path.resolve(roots[0], p);
  if (path.extname(full).toLowerCase() !== ext) throw new Error(`输出路径必须以 ${ext} 结尾: ${p}`);
  const inside = roots.some((r) => {
    const rel = path.relative(r, full);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
  if (!inside) {
    throw new Error(`拒绝写入 ${full}：只允许写入输出根目录 ${roots.join(' ; ')}（可通过环境变量 MESHFORGE_OUTPUT_ROOTS 配置）`);
  }
  return full;
}

const TOOLS = [
  {
    name: 'forge_build',
    description: '编译 GamePipe 游戏建模脚本（严格模式：任何无法识别的写法都会报错并给出修正建议），输出 .glb、Godot 4 .tscn、Unity Editor .cs 与四视图 PNG。支持 CSG 布尔、Loop 细分、样条扫掠、按材质合批、卡通描边、刚体层级关键帧动画、复合碰撞体与性能体检。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'GamePipe 建模脚本代码（先调用 forge_presets 查看语法）' },
        outGlbPath: { type: 'string', description: '可选：导出 .glb 的路径。相对路径基于输出根目录；绝对路径必须位于输出根目录内。开启 exportEngineBundle 时会在同目录输出 .tscn 与 .cs' },
        outPreviewPath: { type: 'string', description: '可选：导出四视图 .png 的路径（规则同 outGlbPath）' },
        lodIndex: { type: 'integer', minimum: 0, maximum: 3, description: '导出 LOD 级别（0=高模，默认 0）' },
        exportEngineBundle: { type: 'boolean', description: '是否同时输出 Godot 4 (.tscn) 与 Unity Editor (.cs) 引擎包（默认 true）' },
        returnImage: { type: 'boolean', description: '是否在响应中内联返回四视图 PNG 供多模态模型检查（默认 true）' },
      },
      required: ['code'],
      additionalProperties: false,
    },
  },
  {
    name: 'forge_presets',
    description: '获取 MeshForge 全部 PBR 材质、美术风格、物理体类型、资源上限与 GamePipe 语法速查。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

function presetsText() {
  return [
    `=== MeshForge ${VERSION} PBR 材质预设 ===`,
    Object.keys(MATERIAL_PRESETS).filter(k => k !== 'cel_outline').join(', '),
    '',
    '=== 美术风格 style= ===',
    Object.keys(ART_STYLES).join(', ') + '（cel_anime 会自动生成反面描边壳；其余风格目前只影响 Studio 预览着色）',
    '',
    '=== 物理体 body= ===',
    BODY_TYPES.join(', ') + '（默认：有骨骼 character，否则 static）',
    '',
    '=== GamePipe 语法速查 ===',
    'asset("dungeon_gate", tex=128, lods=[1.0, 0.5, 0.25], style="lowpoly_fantasy", ground=true, batch=true, platform="pc_indie", body="static")',
    'let w = 4.0            # 变量；参数支持四则运算与 sin/cos/sqrt/min/max/rad/deg/pi，如 move(0, w/2 - 0.1, 0)',
    '部件: wall = box(w, 3, 0.5) | cut(box(1.4, 2.1, 0.8) | move(0, -0.45, 0)) | mat("stone_brick")',
    '原语: box(w,h,d,bevel) | cyl(r,h) 或 cyl(rTop,rBot,h,seg) | cone(r,h,seg) | sphere(r,segU,segV) | torus(major,minor,segMajor,segMinor)',
    '      lathe([[r,y],...], seg) | extrude([[x,y],...], depth, bevel) | sweep([[x,y,z],...], radius|[r...], seg, subdiv, cap=true) | rbox(w,h,d,r,seg)',
    '修改器: move rot scale mirror("x") array(n,dx,dy,dz) radial(n,"z",r) taper twist shear noise(amp,freq,seed) subdiv() smooth_subdiv(levels)',
    '        ground() smooth(angle) uv(scale) mat("name") parent("bone") pivot(x,y,z) collider() no_outline()',
    '骨骼: bone("arm_R", parent="torso", pos=[0.34, 0.22, 0], rot=[0, 0, 0])   # pos/rot 相对父骨骼',
    '挂点: socket("muzzle", [0, 0, 0.68], parent="arm_R")   # 有 parent 时 pos 是相对该骨骼/部件的局部坐标，会跟随动画',
    '碰撞: collider("wall_left", center=[-1.3, 1.5, 0], size=[1.2, 3.0, 0.6])   # 资产根空间',
    '动画: anim("walk", target="leg_L", prop="rot_x", amp=35, period=0.8, phase=0, offset=0)   # prop: pos_x/y/z, rot_x/y/z；|amp|>=359 为持续自转',
    '      同一片段内各轨周期会被规划为整周期闭合（必要时微调并给出提示），同一节点的多条轨道会合并导出',
    '',
    `=== 资源上限 === 单部件 ${LIMITS.maxPartTris} 面，资产总计 ${LIMITS.maxAssetTris} 面，段数 ≤ ${LIMITS.maxSegments}，array/radial ≤ ${LIMITS.maxArrayCount}，smooth_subdiv ≤ ${LIMITS.maxSubdivLevels} 级，单次构建超时 ${TIMEOUT_MS / 1000}s`,
    `=== 输出根目录 === ${outputRoots().join(' ; ')}`,
  ].join('\n');
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const replyError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });
const toolError = (id, text) => reply(id, { isError: true, content: [{ type: 'text', text }] });

// 进行中的构建：requestId -> { worker, timer }
const running = new Map();

function runForgeBuild(id, args) {
  if (typeof args.code !== 'string' || !args.code.trim()) return toolError(id, '构建失败: 参数 code 必须是非空字符串');
  let glbPath = null, previewPath = null;
  try {
    if (args.outGlbPath !== undefined) glbPath = resolveOutPath(args.outGlbPath, '.glb');
    if (args.outPreviewPath !== undefined) previewPath = resolveOutPath(args.outPreviewPath, '.png');
  } catch (err) {
    return toolError(id, `构建失败: ${err.message}`);
  }
  const wantBundle = Boolean(glbPath) && args.exportEngineBundle !== false;
  const wantImage = args.returnImage !== false;
  const baseName = glbPath ? path.basename(glbPath, '.glb') : null;

  const worker = new Worker(WORKER_URL, {
    workerData: {
      code: args.code,
      lodIndex: Number.isInteger(args.lodIndex) ? args.lodIndex : 0,
      wantPng: wantImage || Boolean(previewPath),
      wantBundle,
      baseName,
    },
    resourceLimits: { maxOldGenerationSizeMb: WORKER_MEM_MB },
    stdout: true, // 屏蔽 worker 内任何意外输出，避免污染 stdio 协议通道
    stderr: true,
  });
  let settled = false;
  const finish = (fn) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    running.delete(id);
    worker.terminate().catch(() => {});
    fn();
  };
  const timer = setTimeout(() => finish(() => toolError(id, `构建失败: 超过 ${TIMEOUT_MS / 1000}s 超时上限，已终止（请降低段数/细分级数/阵列数量）`)), TIMEOUT_MS);
  running.set(id, { cancel: () => finish(() => {}) });

  worker.on('message', (msg) => finish(() => {
    if (!msg.ok) return toolError(id, `构建失败: ${msg.error}`);
    try {
      let savedGodot = null, savedUnity = null;
      if (glbPath) {
        fs.mkdirSync(path.dirname(glbPath), { recursive: true });
        fs.writeFileSync(glbPath, Buffer.from(msg.glb));
        if (wantBundle) {
          savedGodot = path.join(path.dirname(glbPath), `${baseName}.tscn`);
          savedUnity = path.join(path.dirname(glbPath), `${baseName}_UnityPrefabBuilder.cs`);
          fs.writeFileSync(savedGodot, msg.tscn);
          fs.writeFileSync(savedUnity, msg.cs);
        }
      }
      if (previewPath && msg.png) {
        fs.mkdirSync(path.dirname(previewPath), { recursive: true });
        fs.writeFileSync(previewPath, Buffer.from(msg.png));
      }
      const summary = {
        assetName: msg.assetName,
        glbBytes: msg.glb.byteLength,
        workerRssMB: msg.rssMB,
        warnings: msg.warnings,
        stats: msg.stats,
        lint: msg.lint,
        savedGlb: glbPath,
        savedGodotTscn: savedGodot,
        savedUnityCS: savedUnity,
        savedPreview: previewPath,
      };
      const content = [{ type: 'text', text: JSON.stringify(summary, null, 2) }];
      if (wantImage && msg.png) content.push({ type: 'image', data: Buffer.from(msg.png).toString('base64'), mimeType: 'image/png' });
      reply(id, { content });
    } catch (err) {
      toolError(id, `构建成功但写文件失败: ${err.message}`);
    }
  }));
  worker.on('error', (err) => finish(() => {
    const oom = err && (err.code === 'ERR_WORKER_OUT_OF_MEMORY' || /memory/i.test(err.message));
    toolError(id, oom ? `构建失败: 超过 ${WORKER_MEM_MB}MB 内存上限，已终止` : `构建失败: ${err.message}`);
  }));
  worker.on('exit', (code) => finish(() => toolError(id, `构建失败: 构建线程意外退出（code=${code}）`)));
}

function handleRequest(req) {
  if (!req || typeof req !== 'object' || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    if (req && req.id !== undefined) replyError(req.id, -32600, 'Invalid Request');
    return;
  }
  const { id, method, params } = req;
  const isNotification = id === undefined;

  switch (method) {
    case 'initialize': {
      const requested = params && params.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0];
      return reply(id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'meshforge-mcp', version: VERSION },
      });
    }
    case 'notifications/initialized':
      return;
    case 'notifications/cancelled': {
      const task = params && running.get(params.requestId);
      if (task) task.cancel(); // 规范：被取消的请求不再回包
      return;
    }
    case 'ping':
      return isNotification ? undefined : reply(id, {});
    case 'tools/list':
      return reply(id, { tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: args = {} } = params || {};
      if (name === 'forge_presets') return reply(id, { content: [{ type: 'text', text: presetsText() }] });
      if (name === 'forge_build') {
        if (!args || typeof args !== 'object' || Array.isArray(args)) return replyError(id, -32602, 'arguments 必须是对象');
        return runForgeBuild(id, args);
      }
      return replyError(id, -32602, `未知工具: ${name}`);
    }
    default:
      if (!isNotification) replyError(id, -32601, `Method not found: ${method}`);
  }
}

export function startMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch (err) {
      return replyError(null, -32700, `Parse error: ${err.message}`);
    }
    try {
      handleRequest(req);
    } catch (err) {
      if (req && req.id !== undefined) replyError(req.id, -32603, `Internal error: ${err.message}`);
    }
  });
  rl.on('close', () => {
    for (const task of running.values()) task.cancel();
  });
}
