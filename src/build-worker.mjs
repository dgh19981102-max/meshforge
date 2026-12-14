// MCP 构建 Worker：在独立线程中编译与导出，主线程可随时超时终止 / 取消，OOM 也不会拖垮 MCP 进程
import { parentPort, workerData } from 'node:worker_threads';
import { compileGamePipe } from './dsl.mjs';
import { exportGLB } from './glb.mjs';
import { renderQuadViewPNG } from './render2d.mjs';
import { generateGodotTscn, generateUnityPrefabScript } from './indie.mjs';

const { code, lodIndex, wantPng, wantBundle, baseName } = workerData;

try {
  const asset = compileGamePipe(code);
  const lod = Math.min(Math.max(0, lodIndex | 0), asset.lodRatios.length - 1);
  const glb = exportGLB(asset, { lodIndex: lod });
  const name = baseName || asset.name;
  parentPort.postMessage({
    ok: true,
    assetName: asset.name,
    stats: asset.stats,
    lint: asset.lint,
    warnings: asset.warnings,
    glb,
    tscn: wantBundle ? generateGodotTscn(asset, `${name}.glb`) : null,
    cs: wantBundle ? generateUnityPrefabScript(asset, `${name}.glb`) : null,
    png: wantPng ? renderQuadViewPNG(asset, 800, 600) : null,
    rssMB: Number((process.memoryUsage().rss / 1048576).toFixed(1)),
  });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err && err.message ? err.message : String(err) });
}
