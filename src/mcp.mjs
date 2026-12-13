// MeshForge 原生 MCP Server（Model Context Protocol over stdio JSON-RPC 2.0）
// 极低上下文占用，直接接入 Claude Code / Cursor / Antigravity 等 AI Agent 实现“写代码→看四视图→改模型→导出GLB”闭环
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { compileGamePipe } from './dsl.mjs';
import { exportGLB } from './glb.mjs';
import { renderQuadViewPNG } from './render2d.mjs';
import { MATERIAL_PRESETS } from './pbr.mjs';
import { ART_STYLES, generateGodotTscn, generateUnityPrefabScript } from './indie.mjs';

const TOOLS = [
  {
    name: 'forge_build',
    description: '编译 GamePipe 游戏建模脚本，支持真3D布尔切割(cut/union)、自动贴地、按材质合批降DrawCall、卡通描边、多动作状态机、复合碰撞体与性能体检，输出 .glb、Godot .tscn、Unity .cs 与四视图 PNG。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'GamePipe 建模脚本代码' },
        outGlbPath: { type: 'string', description: '可选：导出 .glb 的绝对路径（开启 exportEngineBundle 时会在同目录输出 .tscn 与 .cs）' },
        outPreviewPath: { type: 'string', description: '可选：导出四视图 .png 的绝对路径' },
        lodIndex: { type: 'number', description: '导出 LOD 级别（0=高模，1=中模，2=低模，默认0）' },
        exportEngineBundle: { type: 'boolean', description: '是否同时输出 Godot 4 (.tscn) 与 Unity Editor (.cs) 引擎直通包（默认 true）' },
        returnImage: { type: 'boolean', description: '是否在 MCP 响应中内联返回四视图 PNG 供多模态模型直接检查（默认 true）' },
      },
      required: ['code'],
    },
  },
  {
    name: 'forge_presets',
    description: '获取 MeshForge v2（独游专享版）全部 PBR 材质、美术风格主题与 GamePipe 语法速查。',
    inputSchema: { type: 'object', properties: {} },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handleRequest(req) {
  const { id, method, params } = req;

  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'meshforge-mcp', version: '1.0.0' },
      },
    });
  }

  if (method === 'notifications/initialized') return;

  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }

  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params || {};
    try {
      if (name === 'forge_presets') {
        const text = [
          '=== MeshForge v2（独游专享版）PBR 材质预设 ===',
          Object.keys(MATERIAL_PRESETS).join(', '),
          '',
          '=== 美术风格主题 (style=...) ===',
          Object.keys(ART_STYLES).join(', '),
          '',
          '=== GamePipe v2 语法速查 ===',
          'asset("dungeon_gate", style="lowpoly_fantasy", ground=true, batch=true, platform="pc_indie")',
          '布尔切割: wall = box(4, 3, 0.5) | cut(box(1.4, 2.1, 0.8) | move(0, -0.45, 0)) | mat("stone_brick")',
          '独游增强: | noise(amp, freq, seed) | subdiv() | ground() | collider() | no_outline()',
          '复合碰撞盒: collider("pillar_L", center=[-1.3, 1.5, 0], size=[1.2, 3.0, 0.6])',
          '多状态动画: anim("idle"|"walk"|"attack", target="bone", prop="rot_x", amp=35, period=0.8, offset=15)',
        ].join('\n');
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
      }

      if (name === 'forge_build') {
        const asset = compileGamePipe(args.code || '');
        const glbBuf = exportGLB(asset, { lodIndex: args.lodIndex ?? 0 });
        let savedGodot = null, savedUnity = null;
        if (args.outGlbPath) {
          fs.mkdirSync(path.dirname(args.outGlbPath), { recursive: true });
          fs.writeFileSync(args.outGlbPath, glbBuf);
          if (args.exportEngineBundle !== false) {
            const dir = path.dirname(args.outGlbPath);
            const base = path.basename(args.outGlbPath, '.glb');
            savedGodot = path.join(dir, `${base}.tscn`);
            savedUnity = path.join(dir, `${base}_UnityPrefabBuilder.cs`);
            fs.writeFileSync(savedGodot, generateGodotTscn(asset, `${base}.glb`));
            fs.writeFileSync(savedUnity, generateUnityPrefabScript(asset, `${base}.glb`));
          }
        }

        const content = [];
        const rssMB = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
        const summary = {
          assetName: asset.name,
          glbBytes: glbBuf.length,
          rssMemoryMB: Number(rssMB),
          stats: asset.stats,
          lint: asset.lint,
          savedGlb: args.outGlbPath || null,
          savedGodotTscn: savedGodot,
          savedUnityCS: savedUnity,
          savedPreview: args.outPreviewPath || null,
        };
        content.push({ type: 'text', text: JSON.stringify(summary, null, 2) });

        if (args.returnImage !== false || args.outPreviewPath) {
          const png = renderQuadViewPNG(asset, 800, 600);
          if (args.outPreviewPath) {
            fs.mkdirSync(path.dirname(args.outPreviewPath), { recursive: true });
            fs.writeFileSync(args.outPreviewPath, png);
          }
          if (args.returnImage !== false) {
            content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
          }
        }
        return send({ jsonrpc: '2.0', id, result: { content } });
      }

      throw new Error(`未知工具: ${name}`);
    } catch (err) {
      return send({
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: `构建失败: ${err.message}` }] },
      });
    }
  }

  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

export function startMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      handleRequest(JSON.parse(trimmed));
    } catch (err) {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } });
    }
  });
}
