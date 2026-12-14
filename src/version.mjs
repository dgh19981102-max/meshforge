// MeshForge 版本号单一来源（读取 package.json，避免 CLI / MCP / GLB generator 各写各的）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let version = '0.0.0';
try {
  const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  version = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || version;
} catch {
  // 打包或裁剪环境下读不到 package.json 时保持默认值
}

export const VERSION = version;
