// 用 Khronos 官方 glTF-Validator 校验 output/ 下全部 GLB：npm run validate
// gltf-validator 只是开发依赖（npm install 后可用），运行时引擎本身仍然零依赖
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'output');

let validator;
try {
  validator = (await import('gltf-validator')).default;
} catch {
  console.error('未安装 gltf-validator：请先执行 npm install（仅开发依赖）');
  process.exit(2);
}

const files = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter(f => f.endsWith('.glb')).sort() : [];
if (!files.length) {
  console.error('output/ 下没有 GLB，请先运行 npm run bench');
  process.exit(2);
}

let errors = 0, warnings = 0;
for (const f of files) {
  const rep = await validator.validateBytes(new Uint8Array(fs.readFileSync(path.join(OUT, f))), { maxIssues: 500 });
  // MESH_PRIMITIVE_GENERATED_TANGENT_SPACE：未导出 TANGENT、由引擎生成切线，属于预期行为
  const real = rep.issues.messages.filter(m => m.severity <= 1 && m.code !== 'MESH_PRIMITIVE_GENERATED_TANGENT_SPACE');
  const e = real.filter(m => m.severity === 0).length;
  errors += e;
  warnings += real.length - e;
  console.log(`${e || real.length ? '✖' : '✔'} ${f}  错误=${e}  警告=${real.length - e}`);
  for (const m of real.slice(0, 5)) console.log(`    ${m.severity === 0 ? 'ERR' : 'WARN'} ${m.code} ${m.pointer} ${m.message}`);
}
console.log(`\n共 ${files.length} 个 GLB，错误 ${errors}，警告 ${warnings}`);
process.exit(errors > 0 ? 1 : 0);
