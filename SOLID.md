# Curve Loom · 实体过渡件与物理切规（SOLID workshop）

本分支在 Curve Loom 原生普通首页 `index.html` 上新增了「实体过渡件与物理切规」面板（页面底部 `#solid-lab`），并新增全新独立收件/冷开页 `solid.html`。全部为原生 HTML/CSS/JavaScript + 浏览器 API，无框架、无生产库、无 CDN、无构建、无业务后端。Node 侧同一份 `src/solid/*` 内核被 `node --test` 与构建脚本复用。

## 打开与快测

```bash
# 根目录（/workspace）
python3 -m http.server 8000
# 浏览器打开
#   http://127.0.0.1:8000/index.html   普通首页 + 实体面板
#   http://127.0.0.1:8000/solid.html    独立收件 / 390px 冷开续作页

# 旧快测（新增 test/solid.test.mjs 后共 53 项，全部通过）
node --test --test-reporter=tap
```

无任何 npm 依赖需要安装（`package.json` 未加依赖）。

## 规定的真实校验源操作（与自动化 E2E 完全一致）

1. 普通页左侧 `START WITH A SHAPE` 选 **Closed loop** → **Load**（载入 `fixtures/loop.json`，实例 `loop-main`）。
2. 选中 `loop-main`，矩阵框输入 `.02 0 0 .01 0 0` → **Apply matrix**（替换为 `[0.02,0,0,0.01,0,0]`）。
3. 点 **New instance**：克隆同源于 `loop`，UI 复制当前矩阵并把 e/f 各 +30，得到 `instance-1 = [0.02,0,0,0.01,30,30]`。
4. 选中新实例，矩阵输入 `0 .02 -.01 0 0 0` → **Apply matrix**（`[0,0.02,-0.01,0,0,0]`）。
5. 顶部 **Save project** 下载普通工程、右侧 **Export vector SVG** 下载原件 SVG（均保持原功能）。
6. 滚到「实体过渡件与物理切规」→ **从当前普通工程构建两件**。

端口真值（由 `src/solid/ports.mjs` 用原三次曲线求值 + 实例仿射得到，非自报坐标）：

- 下端口 `loop-main` @ z=0：48 点，xy 为轴 (2,1) 的闭合凸曲线，有向面积 +6.266986 mm²；首点 (2,0)，段界 j=12 点 (0,1)。
- 上端口 `instance-1` @ z=3：48 点，xy 为轴 (1,2) 的闭合凸曲线，有向面积 +6.266986 mm²（同手性，det=+0.0002）；首点 (0,2)，j=12 点 (-1,0)。

1 个 Curve Loom 世界单位在本工位 = 1 mm；z 层跨度 3 mm。

## 几何与构造（严格按题面固定连接）

- 每端口沿原四段顺序各取 12 点：段内 `t=j/12, j=0..11`，共 48 点；每点保留 `instanceId / pathId / segmentId / segIndex / sampleJ / t / root / range / u` 谱系与实例身份（`ports.mjs`）。不循环挪动上端点号、不改变原参数对应。
- 9 个周向环 `z=3k/8, k=0..8`，每环 48 点；端环 k=0/8 严格等于上述真实端口。
- 固定连接（`mesh.mjs`）：`a=48k+j, b=48k+(j+1)%48, c=48(k+1)+j, d=48(k+1)+(j+1)%48`；侧面 `[a,b,c]`、`[b,d,c]` 共 768 面；两端以 48 点算术均值为中心扇形封盖各 48 面；总计 **864 面 / 434 顶点 / 1296 条真实边（每边恰两次反向）**，Euler V−E+F=2。
- 朝向整体处理：先按固定模板建面，用题面公式 `sum(dot(a,cross(b,c))/6)` 计算有向体积；若为负则把全部 864 个面统一反转一次，保证实际有向体积为正、闭边配对不变。两端同手性才允许此构造；若仅一端镜像（xy 有向面积异号），`assessPorts` 直接拒绝并保留旧件。
- 中间截面由软件构造（`build.mjs`，策略 `curve-loom-belly-loft-v1`）：
  `L_kj=(1-k/8)P_bottom[j]+(k/8)P_top[j]`（线性母线），
  `R_kj(s)=C_k+(1+s·sin(πk/8))·(L_kj−C_k)`，`C_k` 为该线性环算术均值；端环 `sin0=sinπ=0` 故严格不变。
  对连续参数 `s∈[0,1.2]` 做 61 点确定性网格 + 局部细化，全部候选都用真实三角网度量并过共同硬限。
  - **自动采用件**：在真实合规前沿上以归一化等权效用（体积越高越好、侧壁越低越好）选规范化折中，`s≈0.368`：**V=18.452862 mm³，侧壁=30.611320 mm²**（仅 768 侧面三角面积之和，不含端盖；不做壁厚/力学）。
  - **真实对照件**：合规集中侧壁用料最少的真实构造（`s=0` 纯线性母线）：**V=12.598183 mm³，侧壁=25.522555 mm²**。
  - 损益：采用件比对照多 **+5.854679 mm³** 有效容积、多用 **+5.088765 mm²** 侧壁材料；两件 434 顶点中 >300 个坐标不同，截线与 PNG 均不同。
- 共同硬限（容差 1e-9，不用舍入值）：`V ≥ 12 mm³`、`侧壁 ≤ 37 mm²`、`面 ≤ 864`。默认输入即此；改端口/硬限后点「按当前端口与硬限重新生成」走同一搜索；无合规构造时报错且**保留上一合格实件、画面与下载**（已用无头浏览器验证失败后两画布像素哈希不变、旧 JSON 仍可下载）。

## 规定同点查验（z=1.3125, P=(1.35,1.05)）

该高度位于环 k=3(z=1.125) 与 k=4(z=1.5) 之间，切到 96 个真实侧面三角片。`cut.mjs` 对每个实际三角求平面交线，采用题定一致规则：`|z−zcut|≤1e-10` 的顶点视为在平面上；只取「平面下/在平面 → 严格上侧」的边求交（正 z 相邻层）；删除零长段、同一无向交线只计一次，端点按 1e-9 合并并行走成单一闭环。

| 实体 | P=(1.35,1.05) 判定 | 到截线最近距离 | 截线段数 | 截面面积 mm² |
|---|---|---|---|---|
| 自动采用（鼓腹） | **在内 IN**（绿） | 0.219135136 | 96 | 5.891396 |
| 对照（线性收腰） | **在外 OUT**（红） | 0.285043856 | 96 | 3.214559 |

其他必核层：

- `z=1.27`（普通非环层）：两件均为 **96 段**真实三角交线（采用 A=5.905835；对照 A=3.237621）。
- `z=1.5`（精确落 k=4 环层）：规则只产生该环自身的 **48 条环边**（共边/共享顶点不重复两层），闭环与 k=4 环 48 顶点按环序（允许旋转/反向）完全一致（容差 1e-9）；采用 A=5.864094，对照 A=3.133493。
- `z=0/3` 为端盖层，切规输入直接拒绝并提示范围。
- 点判定用真实闭环的射线法 + 到各段欧氏距离；边界距离 ≤1e-9 算在内（有专门测试）。面板与收件页切规画布均可点击，点击把画布像素反算为毫米物理坐标并标出本次查点/判定。

## 切规 SVG / PNG

- `gaugeSVG()` 输出独立 SVG：`width/height` 以 `mm` 计且与 `viewBox` 跨度一致（**1 SVG 用户单位 = 1 mm**），路径 `d` 为绝对 `M/L/Z` 全精度真实截线坐标，根节点带 `data-cut-z / data-unit="mm" / data-entity-id`，`<metadata>` 内嵌切高、单位、面积、段数、查点结果。
- `parseGaugeSVG()` 是同格式严格子集解析器：白名单元素（`svg/title/desc/metadata/path/circle/text/g/defs`），拒绝 `script/image/use/DOCTYPE/ENTITY/CDATA`、相对命令、非有限数、mm 尺度不一致、缺标记/切高越界等；`loopsMatch()` 按同环序（允许循环移位与反向、1e-9）比对。
- PNG 由画布 `canvas.toBlob` 实际导出（面板「导出当前切规实际画布 PNG」），不是截图报表；两份规范 PNG 在 `deliverables/gauge-{adopted,comparison}-z1.3125.png`，字节不同。

## 独立收件页 `solid.html`（全新页面，390px 可用）

两种用途，均不依赖文件名/预览/`passed`/面积缓存：

1. **冷开续作**：打开 `deliverables/curve-loom-solid-project.json`（格式 `curve-loom-solid-project/1`，内含原普通工程、两件完整实体、两份切规 SVG、会话硬限/切高/查点/所选角色）。页面用 `receive.mjs` 全量复核并恢复画面与条件；「下载包内原采用件 JSON」得到与 `deliverables/solid-adopted.json` **逐字节一致**的记录（已校验）。
2. **独立收件**：多选选择 `deliverables/solid-adopted.json` 与 `solid-comparison.json` 两件（格式 `curve-loom-solid-entity/1`）。每件独立执行：
   - 从内嵌 `ordinaryProject`（`curve-loom/1`）经 `openProject` + `replay` 重放编辑历史，`selectPortPair/samplePort` 重建 48+48 真实端口；
   - 核对端口坐标（1e-9）、实例/段/root/u 参数身份、z 层与仿射矩阵；核对实体端环 48 点与端口逐点一致、两个封盖中心为算术均值；
   - 核对 864 面与固定模板（逐面等于模板或其统一反转）、`windingFlip` 一致性、1296 边各两次、无零面积/非有限面；
   - 用页面当前硬限（默认 12/37/864，可改）与**从实际顶点/面重算**的体积、768 侧面面积判定，并与记录值交叉核对；
   - 按页面当前切高从实际三角网重切、查点；再解析来件 SVG，校验 mm 尺度、切高、实体 id 与路径是否就是本实体该高度的真实截线。
   - SVG 配对区可把任一 SVG 手动配给任一已收实体。

**拒收夹具（已实际验证）**：

- `deliverables/bad-correspondence.json`：来自同一对普通端口、闭边检查完整通过的坏参数对应件——上端 48 点编号整体循环移位 12（一个源段），网格仍 864 面/1296 边配对，但端环与原参数身份逐点不符，且其重算有向体积仅 **5.376809 mm³ < 12**；收件页明确拒收（身份 + 容积双重失败），且已接收的两个合格件卡片仍保留。
- `deliverables/wrong-gauge-paired-to-adopted.svg`：把对照件 z=1.3125 的真实截线路径改标为采用件 id；配给采用件时解析通过但 `loopsMatch=false`，拒收「SVG path does not match the section re-cut from this entity's actual triangles」。真实对照 SVG 配对照件则通过。

## 代码地图

```
src/solid/ports.mjs      端口选择/48点采样/谱系/手性与简单性门禁
src/solid/mesh.mjs       9×48 固定拓扑、封盖、全局朝向、体积/侧壁/边配对/质量/硬限
src/solid/cut.mjs        精确落层规则的真实三角切规、闭环缝合、面积、点内/距离
src/solid/build.mjs      软件自行设计中间环的连续搜索 + 自动采用/对照两件
src/solid/gauge-svg.mjs  毫米 SVG 写出 + 严格子集解析 + 环匹配
src/solid/receive.mjs    实体/工程包信封与独立收件全量复核（Node 与页面共用）
src/solid/render.mjs     固定正交斜投影 3D 预览 + 2D 切规画布（含点击反算）
src/solid/workshop.mjs   index.html 面板控制器（状态、保留上一合格件、下载）
src/solid/check-page.mjs solid.html 控制器（冷开包 + 收件箱 + SVG 配对）
solid.html / solid.css   独立收件页与两套样式（含 390px 媒体查询）
tools/build-deliverables.mjs  用同一内核再生 deliverables/ 全部 JSON/SVG/manifest
tools/independent-audit.mjs   不依赖 solid 内核的独立复核（另写切/体积/SVG 解析）
test/solid.test.mjs      9 组共 20+ 断言（序列真值、拓扑、公式、切层、拆分、拒收…）
```

## 可复查文件（`deliverables/`）

- `ordinary-project.json`：规定操作后的原普通 Curve Loom 工程（`curve-loom/1`，含 base/commands/cursor）。
- `solid-adopted.json` / `solid-comparison.json`：两件实体信封（实际 434 顶点/864 有向面、面元信息、指标、端口谱系快照、内嵌原工程、构造来源与参数）。
- `gauge-adopted-z1.3125.svg` / `gauge-comparison-z1.3125.svg`：规定高度的真实毫米切规 SVG（含查点标记）。
- `gauge-adopted-z1.3125.png` / `gauge-comparison-z1.3125.png`：应用实际画布导出的两份切规 PNG（字节不同）；`*-canvas.png` 为画布元素留档。
- `curve-loom-solid-project.json`：冷开续作包（两件 + 原工程 + 两份 SVG + 会话状态）。
- `bad-correspondence.json`、`wrong-gauge-paired-to-adopted.svg`：两类拒收夹具。
- `manifest.json`：生成时的全部数值与独立复核结论；`independent-audit.txt`：`tools/independent-audit.mjs`（不复用本内核）对 shipped 文件的独立重算结论 `INDEPENDENT AUDIT PASSED`。
- `browser/`：无头 Chromium 真实点击/下载的证据——浏览器导出的工程/SVG/两件 JSON/两份 PNG/续作包、`e2e-report.log`（完整 E2E 日志，`ALL E2E CHECKS PASSED`）、`e2e-errors.json`（`[]`）、各状态截图（桌面面板采用/对照、390px 首页面板、390px 冷开/收件/错配/坏件、桌面收件台）。

自动化证据：`node --test --test-reporter=tap` → **tests 53 / pass 53 / fail 0**；Playwright + 真实 Chromium 对 `http://127.0.0.1:8000` 的端到端流程（规定点击序列、构建数值与 Node 内核逐位一致、画布点击查点、全部下载、改上端矩阵后再生新实体 id、390px 冷开、两件收件通过、正确/错误 SVG 配对、坏对应拒收且保留合格件、浏览器产物再复核、PNG 相异）全部通过，浏览器控制台 0 错误。
