#!/usr/bin/env node
// MeshForge CLI 主入口：build / preview / bench / mcp
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileGamePipe } from '../src/dsl.mjs';
import { exportGLB } from '../src/glb.mjs';
import { renderQuadViewPNG } from '../src/render2d.mjs';
import { startMcpServer } from '../src/mcp.mjs';
import { startStudioServer } from '../src/studio.mjs';
import { generateGodotTscn, generateUnityPrefabScript } from '../src/indie.mjs';
import { VERSION } from '../src/version.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EXAMPLES_DIR = path.join(ROOT, 'examples');
const IS_NPX_OR_PKG = /[\\/]node_modules[\\/]|[\\/]_npx[\\/]/.test(ROOT);
const OUTPUT_DIR = IS_NPX_OR_PKG ? path.join(process.cwd(), 'output') : path.join(ROOT, 'output');

// 输出路径安全：文件名只允许安全字符，且解析后必须仍在输出目录内（防止 asset("../../x") 路径穿越）
function safeOutPath(outDir, fileName) {
  const clean = path.basename(String(fileName)).replace(/[^A-Za-z0-9_.-]/g, '_');
  const root = path.resolve(outDir);
  const full = path.resolve(root, clean);
  if (path.relative(root, full).startsWith('..') || path.isAbsolute(path.relative(root, full))) {
    throw new Error(`拒绝写入输出目录之外的路径: ${fileName}`);
  }
  return full;
}

function printHelp() {
  console.log(`
⚡ MeshForge v${VERSION} — 面向 AI 与独立游戏的零依赖程序化 3D 资产生成器

用法:
  node bin/meshforge.mjs build <script.gf> [--out-dir output] [--all-lods] [--no-png]
      编译 GamePipe 脚本，导出标准 glTF 2.0 (.glb) 与零 GPU 四视图质检图 (.png)

  node bin/meshforge.mjs studio [--port 7860]
      启动零外网依赖 WebGL2 实时 PBR 预览与热编辑工作台

  node bin/meshforge.mjs bench
      批量构建 examples/ 下全部游戏资产，输出耗时、文件大小、LOD 减面比与内存占用对比报告

  node bin/meshforge.mjs mcp
      以 stdio JSON-RPC 模式启动原生 MCP Server，直接接入 AI Agent
`);
}

function buildOne(filePath, outDir, opts = {}) {
  const code = fs.readFileSync(filePath, 'utf8');
  const tTotal0 = performance.now();
  const asset = compileGamePipe(code);

  fs.mkdirSync(outDir, { recursive: true });
  const tGlb0 = performance.now();
  const glb0 = exportGLB(asset, { lodIndex: 0 });
  const glbMs = Number((performance.now() - tGlb0).toFixed(2));

  const baseName = (asset.name || path.basename(filePath, '.gf')).replace(/[^A-Za-z0-9_-]/g, '_');
  const glbPath = safeOutPath(outDir, `${baseName}.glb`);
  fs.writeFileSync(glbPath, glb0);

  // 独游直通包：自动生成 Godot 4 (.tscn) 与 Unity Editor (.cs) 预制体组装器
  const godotPath = safeOutPath(outDir, `${baseName}.tscn`);
  const unityPath = safeOutPath(outDir, `${baseName}_UnityPrefabBuilder.cs`);
  fs.writeFileSync(godotPath, generateGodotTscn(asset, `${baseName}.glb`));
  fs.writeFileSync(unityPath, generateUnityPrefabScript(asset, `${baseName}.glb`));

  const extraLods = [];
  if (opts.allLods) {
    for (let i = 1; i < asset.lodRatios.length; i++) {
      // LOD 文件同样内嵌贴图：纯因子材质会在 LOD 切换时产生明显的亮度/细节跳变
      const buf = exportGLB(asset, { lodIndex: i });
      const p = safeOutPath(outDir, `${baseName}_LOD${i}.glb`);
      fs.writeFileSync(p, buf);
      extraLods.push({ lod: i, path: p, bytes: buf.length });
    }
  }

  let pngPath = null;
  let pngMs = 0;
  if (!opts.noPng) {
    const tPng0 = performance.now();
    const png = renderQuadViewPNG(asset, 960, 720);
    pngMs = Number((performance.now() - tPng0).toFixed(2));
    pngPath = safeOutPath(outDir, `${baseName}_quadview.png`);
    fs.writeFileSync(pngPath, png);
  }

  const totalMs = Number((performance.now() - tTotal0).toFixed(2));
  const rssMB = Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1));
  return { asset, glbPath, godotPath, unityPath, glbBytes: glb0.length, extraLods, pngPath, glbMs, pngMs, totalMs, rssMB };
}

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === '--help' || cmd === '-h') {
  printHelp();
  process.exit(0);
}

if (cmd === 'mcp') {
  startMcpServer();
} else if (cmd === 'studio') {
  const pIdx = args.indexOf('--port');
  const port = pIdx !== -1 ? Number(args[pIdx + 1]) : 7860;
  startStudioServer(EXAMPLES_DIR, port);
} else if (cmd === 'build') {
  const input = args[1];
  if (!input) { console.error('请提供 .gf 脚本路径'); process.exit(1); }
  const outIdx = args.indexOf('--out-dir');
  const outDir = outIdx !== -1 ? args[outIdx + 1] : OUTPUT_DIR;
  const res = buildOne(input, outDir, {
    allLods: args.includes('--all-lods'),
    noPng: args.includes('--no-png'),
  });
  console.log(`✔ 构建完成: ${res.asset.name}`);
  console.log(`  GLB 资产: ${res.glbPath} (${(res.glbBytes / 1024).toFixed(1)} KB)`);
  if (res.pngPath) console.log(`  四视图 PNG: ${res.pngPath}`);
  console.log(`  LOD 三角面: LOD0=${res.asset.stats.lodTriangles[0]} → LOD1=${res.asset.stats.lodTriangles[1]} → LOD2=${res.asset.stats.lodTriangles[2]}`);
  console.log(`  部件=${res.asset.stats.partCount}, 材质=${res.asset.stats.materialCount}, 挂点=${res.asset.stats.socketCount}, 骨骼=${res.asset.stats.boneCount}, 动画=${res.asset.stats.animationCount}`);
  console.log(`  耗时: 几何编译 ${res.asset.stats.compileMs}ms | GLB+PBR打包 ${res.glbMs}ms | 零GPU四视图 ${res.pngMs}ms | 总计 ${res.totalMs}ms`);
  console.log(`  峰值运存 (RSS): ${res.rssMB} MB`);
  for (const w of res.asset.warnings) console.log(`  ⚠ ${w}`);
} else if (cmd === 'bench') {
  const files = fs.readdirSync(EXAMPLES_DIR).filter(f => f.endsWith('.gf')).sort();
  console.log('=== ⚡ MeshForge 游戏资产全管线基准实测 ===\n');
  const rows = [];
  for (const f of files) {
    const res = buildOne(path.join(EXAMPLES_DIR, f), OUTPUT_DIR, { allLods: true });
    const st = res.asset.stats;
    rows.push({
      资产: res.asset.name,
      评级: `${res.asset.lint.grade}(${res.asset.lint.score})`,
      'LOD0->1->2面数': st.lodTriangles.join('->'),
      'DrawCall(合批)': st.drawCallsBeforeBatch !== st.drawCallsAfterBatch
        ? `${st.drawCallsBeforeBatch}->${st.drawCallsAfterBatch}(-${st.drawCallSavedPct}%)`
        : `${st.drawCallsAfterBatch}`,
      '导出网格(含描边)': st.drawCallsExported,
      '导出面数(含描边)': st.trianglesExported,
      碰撞盒: st.colliderCount,
      动作轨道: st.animationClips.length ? st.animationClips.join('/') : '-',
      'GLB(KB)': Number((res.glbBytes / 1024).toFixed(1)),
      '编译+GLB(ms)': Number((st.compileMs + res.glbMs).toFixed(1)),
      'RSS(MB)': res.rssMB,
    });
  }
  console.table(rows);
  // 统计项目源代码总大小
  const srcFiles = [
    path.join(ROOT, 'bin', 'meshforge.mjs'),
    ...fs.readdirSync(path.join(ROOT, 'src')).map(f => path.join(ROOT, 'src', f)),
  ];
  const totalCodeKB = (srcFiles.reduce((s, f) => s + fs.statSync(f).size, 0) / 1024).toFixed(1);
  console.log(`\n📦 引擎核心总代码体积: ${totalCodeKB} KB（0 个运行时 npm 依赖，需 Node.js 20+）`);
  console.log(`🧠 进程最终常驻内存 (RSS): ${(process.memoryUsage().rss / 1024 / 1024).toFixed(1)} MB`);
  console.log(`📁 全部成品已输出至: ${OUTPUT_DIR}`);
} else {
  console.error(`未知命令: ${cmd}`);
  printHelp();
  process.exit(1);
}
