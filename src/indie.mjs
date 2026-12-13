// MeshForge 独游专项优化引擎：
// 1. 美术风格主题与二次元反面描边 (Art Style & Cel Outline)
// 2. 按材质自动静态合批器 (DrawCall 骤降)
// 3. 独游资产性能红绿灯体检仪 (Game Asset Linter / Budget Guard)
// 4. Godot 4 (.tscn) 与 Unity (C# Prefab Builder) 引擎直通包导出器
import { Mesh } from './mesh.mjs';

export const ART_STYLES = {
  pbr_standard: {
    id: 'pbr_standard',
    label: '写实 PBR',
    outline: false,
    outlineWidth: 0,
    celSteps: 0,
    saturation: 1.0,
  },
  cel_anime: {
    id: 'cel_anime',
    label: '二次元赛璐珞（带描边）',
    outline: true,
    outlineWidth: 0.015,
    celSteps: 3,
    saturation: 1.18,
  },
  lowpoly_fantasy: {
    id: 'lowpoly_fantasy',
    label: '低模奇幻（块面暖光）',
    outline: false,
    outlineWidth: 0,
    celSteps: 4,
    saturation: 1.22,
  },
  ps1_retro: {
    id: 'ps1_retro',
    label: 'PS1 独立复古',
    outline: false,
    outlineWidth: 0,
    celSteps: 5,
    saturation: 0.90,
  },
};

export const PLATFORM_BUDGETS = {
  mobile:   { label: '移动端/Switch', maxTris: 2500, maxDrawCalls: 4, maxBones: 24 },
  vr:       { label: 'VR / Quest',    maxTris: 4000, maxDrawCalls: 5, maxBones: 32 },
  pc_indie: { label: 'PC 独立游戏',   maxTris: 8000, maxDrawCalls: 8, maxBones: 64 },
};

/**
 * 静态按材质自动合批：将无骨骼/无动画的静态部件按材质合并，大幅压低 DrawCall
 */
export function batchStaticParts(asset) {
  const animatedTargets = new Set(asset.animations.map(a => a.target));
  const dynamicParts = [];
  const staticGroups = new Map(); // material -> part[]

  for (const p of asset.parts) {
    const isDynamic = Boolean(p.parent) || animatedTargets.has(p.name) || p.keepSeparate;
    if (isDynamic) {
      dynamicParts.push(p);
    } else {
      const key = p.mesh.material;
      if (!staticGroups.has(key)) staticGroups.set(key, []);
      staticGroups.get(key).push(p);
    }
  }

  const batchedParts = [...dynamicParts];
  for (const [mat, list] of staticGroups.entries()) {
    if (list.length === 1) {
      batchedParts.push(list[0]);
      continue;
    }
    const lodCount = list[0].lodMeshes.length;
    const mergedLods = [];
    for (let li = 0; li < lodCount; li++) {
      const m = new Mesh();
      m.material = mat;
      for (const p of list) {
        const lm = p.lodMeshes[Math.min(li, p.lodMeshes.length - 1)].clone();
        if (p.pivot && (p.pivot[0] || p.pivot[1] || p.pivot[2])) {
          lm.translate(p.pivot[0], p.pivot[1], p.pivot[2]);
        }
        m.merge(lm);
      }
      mergedLods.push(m);
    }
    batchedParts.push({
      name: `batch_${mat}`,
      mesh: mergedLods[0],
      parent: null,
      pivot: [0, 0, 0],
      lodMeshes: mergedLods,
      isBatched: true,
      mergedCount: list.length,
    });
  }

  const beforeDC = asset.parts.length;
  const afterDC = batchedParts.length;
  return {
    ...asset,
    parts: batchedParts,
    stats: {
      ...asset.stats,
      drawCallsBeforeBatch: beforeDC,
      drawCallsAfterBatch: afterDC,
      drawCallSavedPct: beforeDC > 0 ? Math.round(((beforeDC - afterDC) / beforeDC) * 100) : 0,
      partCount: batchedParts.length,
    },
  };
}

/**
 * 为资产生成二次元/风格化反面描边网格（导出至 GLB 或预览时启用）
 */
export function applyCelOutline(asset, thickness = 0.014) {
  const withOutlines = [];
  for (const p of asset.parts) {
    withOutlines.push(p);
    if (p.mesh.material === 'cel_outline' || p.noOutline) continue;
    const outLod0 = p.mesh.createOutlineMesh(thickness);
    const outLods = p.lodMeshes.map((lm, i) => i === 0 ? outLod0 : lm.createOutlineMesh(thickness));
    withOutlines.push({
      name: `${p.name}_outline`,
      mesh: outLod0,
      parent: p.parent,
      pivot: p.pivot,
      lodMeshes: outLods,
      isOutline: true,
    });
  }
  return { ...asset, parts: withOutlines };
}

/**
 * 独游资产性能红绿灯体检仪（自动检测 DrawCall、面数、贴地原点、LOD 降面率、碰撞体）
 */
export function lintGameAsset(asset) {
  const platformKey = asset.budget?.platform || 'pc_indie';
  const preset = PLATFORM_BUDGETS[platformKey] || PLATFORM_BUDGETS.pc_indie;
  const maxTris = asset.budget?.maxTris ?? preset.maxTris;
  const maxDC = asset.budget?.maxDrawCalls ?? preset.maxDrawCalls;

  const lod0Tris = asset.stats.lodTriangles[0] || 0;
  const lod2Tris = asset.stats.lodTriangles[2] ?? lod0Tris;
  const rawDC = asset.stats.drawCallsBeforeBatch ?? asset.parts.length;
  const optDC = asset.stats.drawCallsAfterBatch ?? asset.parts.length;
  const minY = asset.collider?.min?.[1] ?? 0;

  const checks = [];
  let score = 100;

  // 1. 面数预算检查
  if (lod0Tris <= maxTris) {
    checks.push({ level: 'pass', title: '面数预算', detail: `LOD0=${lod0Tris} 面 <= ${preset.label}上限 ${maxTris} 面` });
  } else {
    score -= 20;
    checks.push({ level: 'warn', title: '面数超标', detail: `LOD0=${lod0Tris} 面超过 ${preset.label}建议上限 ${maxTris} 面，建议减段数或启用 LOD1` });
  }

  // 2. DrawCall 合批检查
  if (optDC <= maxDC) {
    const saved = rawDC > optDC ? `（已自动合批：${rawDC} → ${optDC}，省 ${Math.round((1 - optDC / rawDC) * 100)}%）` : '';
    checks.push({ level: 'pass', title: 'DrawCall 合批', detail: `当前 ${optDC} 次 <= 目标 ${maxDC} 次 ${saved}` });
  } else {
    score -= 18;
    checks.push({ level: 'warn', title: 'DrawCall 偏高', detail: `当前 ${optDC} 个独立网格（上限 ${maxDC}），建议开启 batch=true 按材质静态合批` });
  }

  // 3. 贴地原点检查（防止进 Unity/Godot 埋进地里）
  if (Math.abs(minY) <= 0.05) {
    checks.push({ level: 'pass', title: '引擎原点贴地', detail: `底面 Y=${minY.toFixed(3)}m，完美对齐地面 Y=0` });
  } else {
    score -= 10;
    checks.push({ level: 'info', title: '非地面原点', detail: `底面 Y=${minY.toFixed(2)}m（手持武器/悬浮物属正常；若是场景/角色建议加 ground=true）` });
  }

  // 4. LOD 降面效率检查
  const lodReduction = lod0Tris > 0 ? Math.round((1 - lod2Tris / lod0Tris) * 100) : 0;
  if (lodReduction >= 50) {
    checks.push({ level: 'pass', title: '多级 LOD 链', detail: `LOD0→LOD2 降面 ${lodReduction}%（${lod0Tris}→${lod2Tris} 面）` });
  } else {
    score -= 8;
    checks.push({ level: 'warn', title: 'LOD 降面偏低', detail: `仅降低 ${lodReduction}%，远景优化空间有限` });
  }

  // 5. 复合碰撞体检查
  const colCount = asset.colliders?.length || 0;
  if (colCount > 1) {
    checks.push({ level: 'pass', title: '精准复合碰撞体', detail: `已生成 ${colCount} 个独立 BoxCollider（支持门洞穿行/精准受击）` });
  } else {
    checks.push({ level: 'pass', title: '基础碰撞盒', detail: `已生成标准 AABB 包围碰撞盒` });
  }

  const grade = score >= 92 ? 'S' : score >= 80 ? 'A' : score >= 65 ? 'B' : 'C';
  return {
    platform: preset.label,
    score: Math.max(0, score),
    grade,
    checks,
  };
}

/**
 * 生成 Godot 4 标准 .tscn 场景文件（直接双击打开，自动挂载 GLB + 复合 CollisionShape3D + Marker3D 挂点）
 */
export function generateGodotTscn(asset, glbFilename) {
  const colliders = (asset.colliders && asset.colliders.length > 0)
    ? asset.colliders
    : [{ name: 'main_bounds', center: asset.collider.center, size: asset.collider.size }];

  const subResLines = [];
  const colNodes = [];

  colliders.forEach((col, i) => {
    const id = `BoxShape3D_${i + 1}`;
    const [sx, sy, sz] = col.size.map(v => Math.max(0.02, Number(v.toFixed(4))));
    const [cx, cy, cz] = col.center.map(v => Number(v.toFixed(4)));
    subResLines.push(`[sub_resource type="BoxShape3D" id="${id}"]\nsize = Vector3(${sx}, ${sy}, ${sz})\n`);
    colNodes.push(
      `[node name="Col_${col.name}" type="CollisionShape3D" parent="StaticBody3D"]\n` +
      `transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, ${cx}, ${cy}, ${cz})\n` +
      `shape = SubResource("${id}")\n`
    );
  });

  const socketNodes = asset.sockets.map((s) => {
    const [x, y, z] = s.pos.map(v => Number(v.toFixed(4)));
    return (
      `[node name="SOCKET_${s.name}" type="Marker3D" parent="."]\n` +
      `transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, ${x}, ${y}, ${z})\n`
    );
  });

  return `[gd_scene load_steps=${colliders.length + 2} format=3]

[ext_resource type="PackedScene" path="res://${glbFilename}" id="1_mesh"]

${subResLines.join('\n')}
[node name="${asset.name}" type="Node3D"]

[node name="VisualModel" parent="." instance=ExtResource("1_mesh")]

[node name="StaticBody3D" type="StaticBody3D" parent="."]

${colNodes.join('\n')}
${socketNodes.join('\n')}
`;
}

/**
 * 生成 Unity Editor C# 一键预制体组装器（自动建 Prefab + 挂复合 BoxCollider + 建挂点空物体）
 */
export function generateUnityPrefabScript(asset, glbFilename) {
  const safeClass = ('MeshForge_' + asset.name).replace(/[^a-zA-Z0-9_]/g, '_');
  const colliders = (asset.colliders && asset.colliders.length > 0)
    ? asset.colliders
    : [{ name: 'main_bounds', center: asset.collider.center, size: asset.collider.size }];

  const colCode = colliders.map((c) => {
    const [cx, cy, cz] = c.center.map(v => `${v.toFixed(4)}f`);
    const [sx, sy, sz] = c.size.map(v => `${Math.max(0.02, v).toFixed(4)}f`);
    return `        {
            var col = root.AddComponent<BoxCollider>();
            col.center = new Vector3(${cx}, ${cy}, ${cz});
            col.size = new Vector3(${sx}, ${sy}, ${sz});
        }`;
  }).join('\n');

  const sockCode = asset.sockets.map((s) => {
    const [x, y, z] = s.pos.map(v => `${v.toFixed(4)}f`);
    return `        CreateSocket(root.transform, "SOCKET_${s.name}", new Vector3(${x}, ${y}, ${z}));`;
  }).join('\n');

  return `// 由 MeshForge AI 游戏建模引擎自动生成 — 放入 Unity 项目 Assets/Editor/ 目录即可使用
#if UNITY_EDITOR
using UnityEngine;
using UnityEditor;

public static class ${safeClass}_Builder
{
    [MenuItem("MeshForge/一键组装 Prefab/${asset.name}")]
    public static void BuildPrefab()
    {
        string glbPath = "Assets/${glbFilename}";
        var modelPrefab = AssetDatabase.LoadAssetAtPath<GameObject>(glbPath);
        if (modelPrefab == null)
        {
            Debug.LogError("[MeshForge] 请先将 ${glbFilename} 放到 Unity 的 Assets/ 目录下！");
            return;
        }

        var root = new GameObject("${asset.name}");
        var visual = (GameObject)PrefabUtility.InstantiatePrefab(modelPrefab);
        visual.transform.SetParent(root.transform, false);

        // 自动挂载精准复合碰撞体（共 ${colliders.length} 个，门洞可穿行）
${colCode}

        // 自动校验引擎标准挂点
${sockCode || '        // 无额外挂点'}

        string outPath = "Assets/${asset.name}.prefab";
        PrefabUtility.SaveAsPrefabAsset(root, outPath);
        Object.DestroyImmediate(root);
        Debug.Log("[MeshForge] Prefab 已生成: " + outPath);
    }

    private static void CreateSocket(Transform parent, string name, Vector3 pos)
    {
        if (parent.Find(name) != null) return;
        var go = new GameObject(name);
        go.transform.SetParent(parent, false);
        go.transform.localPosition = pos;
    }
}
#endif
`;
}
