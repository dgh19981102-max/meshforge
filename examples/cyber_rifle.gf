# 赛博脉冲步枪 — MeshForge GamePipe 资产脚本
# 展示：轮廓拉伸倒角、旋转成型枪管、战术导轨阵列、镜像散热片、PBR多材质、自动静态合批、LOD、引擎挂点
asset("cyber_pulse_rifle", tex=128, lods=[1.0, 0.50, 0.25], batch=true, platform="pc_indie", body="rigid")

# 1. 主机匣（2D 侧影轮廓拉伸 + 硬表面斜角倒角）
receiver_main = extrude([
  [-0.36, -0.07], [0.34, -0.07], [0.40, 0.01],
  [0.34, 0.11], [-0.28, 0.11], [-0.38, 0.03]
], 0.12, 0.016) | rot(0, 90, 0) | mat("gunmetal")

# 2. 上机匣钛合金护盖
upper_shroud = box(0.11, 0.055, 0.62, 0.012) | move(0, 0.115, 0.02) | mat("titanium")

# 3. 顶部皮卡汀尼战术导轨（14节阵列）
top_rail_base = box(0.052, 0.014, 0.54, 0.003) | move(0, 0.148, 0.04) | mat("gunmetal")
top_rail_teeth = box(0.056, 0.012, 0.018, 0.002) | move(0, 0.158, -0.20) | array(14, 0, 0, 0.036) | mat("brushed_steel")

# 4. 碳纤维前护木与双侧战术散热槽
handguard = box(0.118, 0.115, 0.38, 0.018) | move(0, 0.03, 0.46) | mat("carbon_fiber")
side_vents = box(0.016, 0.045, 0.022, 0.003) | move(0.062, 0.035, 0.34) | array(6, 0, 0, 0.045) | mirror("x") | mat("titanium")

# 5. 双侧等离子发光导流管（镜像）
plasma_rails = cyl(0.011, 0.011, 0.44, 10) | rot(90, 0, 0) | move(0.064, 0.075, 0.30) | mirror("x") | mat("cyber_cyan_glow")

# 6. 旋转成型消音精密枪管 + 枪口制退器
barrel = lathe([
  [0.034, 0.00], [0.034, 0.16], [0.024, 0.18],
  [0.024, 0.34], [0.030, 0.36], [0.030, 0.44],
  [0.020, 0.46], [0.020, 0.52], [0.028, 0.54], [0.022, 0.60]
], 16) | rot(90, 0, 0) | move(0, 0.052, 0.56) | mat("brushed_steel")

# 枪管下方辅助激光指示器
under_laser = cyl(0.018, 0.018, 0.22, 12) | rot(90, 0, 0) | move(0, -0.022, 0.54) | mat("gunmetal")
laser_lens = cyl(0.012, 0.012, 0.015, 10) | rot(90, 0, 0) | move(0, -0.022, 0.652) | mat("crimson_core")

# 7. 人体工学倾角握把 + 扳机护圈
pistol_grip = box(0.068, 0.20, 0.095, 0.012) | shear("z", "y", 0.32) | move(0, -0.15, -0.18) | mat("tactical_polymer")
trigger_guard = box(0.042, 0.014, 0.15, 0.003) | move(0, -0.115, -0.06) | mat("gunmetal")

# 8. 倾斜能量弹匣 + 发光电量条
magazine = box(0.064, 0.23, 0.11, 0.01) | shear("z", "y", -0.22) | move(0, -0.17, 0.14) | mat("tactical_polymer")
mag_energy = box(0.070, 0.13, 0.022, 0.003) | shear("z", "y", -0.22) | move(0, -0.17, 0.155) | mat("cyber_cyan_glow")

# 9. 科幻镂空枪托 + 贴腮板 + 缓冲尾垫
stock_upper = box(0.072, 0.065, 0.36, 0.012) | move(0, 0.055, -0.52) | mat("titanium")
stock_lower = box(0.052, 0.036, 0.34, 0.008) | rot(-14, 0, 0) | move(0, -0.055, -0.52) | mat("carbon_fiber")
stock_pad = box(0.082, 0.22, 0.048, 0.012) | move(0, -0.005, -0.70) | mat("tactical_polymer")

# 10. 全息瞄准镜（镜架 + 护框 + 琥珀色全息视窗）
scope_mount = box(0.066, 0.032, 0.16, 0.006) | move(0, 0.175, -0.02) | mat("gunmetal")
scope_hood = box(0.082, 0.082, 0.15, 0.012) | move(0, 0.225, -0.02) | mat("titanium")
scope_glass = box(0.062, 0.058, 0.158, 0.004) | move(0, 0.225, -0.02) | mat("cyber_amber_glow")

# 11. 引擎标准挂点（导进 Unity/UE 直接绑手部骨骼、发射枪口火光）
socket("muzzle_fx", [0, 0.052, 1.18], rot=[0, 0, 0])
socket("grip_main", [0, -0.14, -0.18], rot=[15, 0, 0])
socket("grip_fore", [0, -0.02, 0.45], rot=[0, 0, 0])
socket("scope_eye", [0, 0.225, -0.15], rot=[0, 0, 0])
