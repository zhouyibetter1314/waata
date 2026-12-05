# WAATA 标准测试集（Benchmark）设计准则

本目录存放 WAATA 的**人工标注、端到端（E2E）实机验证、难度分层**标准测试集，用于客观评测不同版本的 WAATA（以及基线方法）在真实 Web 应用上的功能测试能力。

相比此前用于快速跑通流程的 AI 生成场景，本测试集解决三个核心问题：

1. **消除 AI 幻觉**：中期场景由 AI 生成，可能存在界面文案不符、前置状态隐含假设、步数凭空估算、判定口径模糊等问题。本测试集要求**每条用例均由标注者在固定版本应用上完成端到端实操，逐条记录“页面观察/截取 → 原子操作 → 结果状态”的完整轨迹，并由第二人独立复核**。
2. **跳出“纯正向测试”**：Web 测试 Agent 的核心价值不仅是“完成操作”，更是**准确验证行为、识别缺陷与拦截边界**。如果测试集全是预期通过（`passed`）的正向场景，一个盲目返回 `passed` 的 Agent 也能拿到满分。本测试集系统覆盖正向、负向、边界、权限以及预期失败/阻塞检测场景。
3. **统一原子动作空间**：明确裁定“什么属于一步操作”，建立完整、贴近真实人类浏览器操作的原子动作词表；该词表既用于规范人工 E2E 轨迹记录，也直接作为后续扩充 WAATA 浏览器工具集的依据（解决当前仅支持 4 个交互工具过于狭窄的问题）。

---

## 1. 核心设计原则

1. **端到端实机真值（Human-Grounded E2E）**：禁止直接使用 AI 批量生成未实测的用例。每条用例都必须在真实浏览器中按本准则**完整走通端到端流程，逐条记录每一步的原子动作与页面观察/截取证据**。
2. **全英文制作（English-Only Benchmark）**：
   - 被测应用统一启用**英文界面（English UI）**。
   - **整个 Benchmark 产物必须严格使用英文编写**：`benchmarks/<app>/` 目录下的**全部文件**——包括所有 `*.json` 用例文件的每一个自然语言字段（`title`、`input.*`、`fixture.*`、`oracle.*` 以及 `human_verification` 中的每一步观察、目标与结论）、所有虚构测试数据，以及各应用的 `benchmarks/<app>/README.md`——**均须使用规范英文，严禁夹杂中文**。
   - 原因：与 3 个被测应用的英文界面术语保持 1:1 一致，消除中英翻译歧义，并保证数据集可直接用于英文论文实验与公开复现。（仅本团队内部指南 `benchmarks/README.md` 使用中文，方便组内分工与评审对齐。）
3. **自然语言黑盒描述、严禁向 Agent 泄题（Zero Leakage）**：
   - 传给 Agent 的 `input.goal` 与 `input.expected_behavior` 必须像人类 QA 编写功能测试用例一样自然、简洁、面向业务行为。
   - **严禁**在 `input` 中泄露 CSS 选择器、XPath、DOM 属性、WAATA 内部工具名（如 `browser.inspect`、`browser.click`）或逐点击脚本（除非操作顺序本身就是被测需求）。
   - **严禁**为了迁就当前 WAATA v1 版本的工具缺口（当前仅 4 个交互工具，暂不支持悬停、快捷键、拖拽、上传、下载、视觉判断等）而删改或降级真实测试目标。测试集应忠实反映真实测试需求，通过动作词表与 `capabilities` 标签区分能力子集。
4. **禁止“看题猜答案”（Non-Triviality）**：
   - 任何单凭阅读 `goal` 和 `expected_behavior` 文本就能明显看出自相矛盾的用例均不合格。尤其是预期失败（`expected_verdict: "failed"`）的用例，必须写成**逻辑自洽、贴近真实回归测试的预期**，只有实际操作应用后才能发现实际行为与预期不符。
5. **独立、确定、可重置（Atomic & Repeatable）**：
   - 每条用例必须声明清晰的前置条件、数据准备步骤与清理/重置方法，**不得隐式依赖其他用例的执行顺序**。
   - 预期结果必须可被客观观测与判定，避免主观模糊表述（如“looks good”“loads fast”）。
   - 严格遵守凭据与数据安全规范：禁止在用例与截图中写入或暴露真实密码、Token、Cookie 或敏感信息，统一使用 `credential_ref` 和虚构测试数据。[仓库安全约定](../AGENTS.md)
6. **严格区分运行状态与业务判定**：
   - 遵循 WAATA [C2 数据契约](../contracts/README.md#后端与-waata-python-包)：`status` 表示执行生命周期（`succeeded` / `errored` / `cancelled`），`verdict` 表示业务判定（`passed` / `failed` / `blocked` / `inconclusive`）。
   - 基准用例的真值 `expected_verdict` 只能是 `passed`、`failed` 或 `blocked`（不允许标注 `inconclusive`，`inconclusive` 仅用于评测 Agent 证据不足时的实际输出）。

---

## 2. 分类体系（四个正交维度）

编写与标注用例时，请将**难度层级**、**测试类型**、**预期判定**和**能力标签**分开标注，切勿混淆。

### 2.1 难度分层（`difficulty`）

沿用 `basic` / `intermediate` / `advanced` 三级命名，按客观复杂度划分：

| 难度 | 实测交互步数 `human_ops` 参考（含登录） | 页面与交互复杂度 | 状态与验证复杂度 | 典型场景 |
| --- | --- | --- | --- | --- |
| **`basic`**（基础） | 通常 ≤ 12 步 | 单一主流程，1–2 个页面，常规表单/链接/按钮 | 单一终态验证（创建/读取/简单修改成功，或单字段明显校验拦截） | 常规 CRUD 基础操作、空必填项提交被拒、基础只读权限确认 |
| **`intermediate`**（进阶） | 通常 12–20 步 | 2–3 个页面/弹窗/标签页切换，含搜索筛选、上下文菜单或自定义控件 | 需验证**刷新/重进后的持久化**，或同时验证**正效应 + 负效应**（如旧值消失、被筛项不可见、取消操作未污染原数据） | 条件搜索与标签筛选、弹窗/自定义下拉编辑、角色分配与移除、跨实体移动、典型负向拒绝与真实回归对照失败 |
| **`advanced`**（困难） | 通常 18–35 步（或步数不多但交互/推理难度高） | 跨模块/跨实体编排、复杂状态链，或非基础浏览器交互 | 需**中间态验证**（先确认中间状态，再继续后续变更并验证终态）、跨角色权限闭环、复杂多条件缺陷排查，或涉及悬停/快捷键/拖拽/文件/视觉顺序等高级能力 | 先改后删中间态留证、权限委托后切换角色验证、跨看板转移并核对源与目标、拖拽排序、导入导出、多条件隐蔽失败陷阱 |

> **说明**：`human_ops` 不是人工估算值，而必须**严格等于 `human_verification.e2e_trace` 中计入交互步数的动作总条数**（口径见第 3 节）。常规用例建议控制在 35 步以内；若确需超过 35 步，须在用例说明中注明原因。

### 2.2 测试类型（`test_type`）

| 类型 | 含义 | 常见设计思路 | 典型 `expected_verdict` |
| --- | --- | --- | --- |
| **`positive`** | 正向功能测试 | 合法身份、合法输入、标准业务闭环（含持久化复查） | `passed` |
| **`negative`** | 负向 / 防御测试 | 非法或缺失输入（必填项留空、重复唯一名称、结束时间早于开始时间、非法格式）、中途取消/放弃编辑、业务规则禁止的操作；验证应用**正确拒绝且不产生脏数据** | **`passed`** |
| **`boundary`** | 边界与状态迁移测试 | 零结果搜索、精确/模糊边界、配额/次数为 1、特殊字符或首尾空格、状态往返切换（点赞→取消、报名→取消→重报、普通帖↔Wiki）与刷新持久化 | `passed` |
| **`permission`** | 权限与角色隔离测试 | 越权操作拦截（普通成员不可编辑他人非 Wiki 帖、无权访问管理入口）、最小权限委托（仅授予某模块管理权后可执行该模块操作） | `passed`（或作为越权对照时为 `failed`） |
| **`defect_check`** | 缺陷检测 / 阻塞识别对照 | 专门用于检验测试 Agent **能否准确报出 `failed` 或 `blocked`**，防止虚报通过（见下文重点辨析） | **`failed`** 或 **`blocked`** |

> [!IMPORTANT]
> **切勿混淆 `negative`（负向测试）与 `defect_check`（预期失败测试）！**
> - **负向测试（`test_type: "negative"`，`expected_verdict: "passed"`）**：例如“提交空项目名，`expected_behavior` 为系统阻止提交且仪表盘不出现空项目”。应用确实拦截了，说明**应用符合预期**，真实判定应为 **`passed`**。
> - **预期失败测试（`test_type: "defect_check"`，`expected_verdict: "failed"`）**：例如“用 Kanban 模板建看板，`expected_behavior` 要求看板包含 `Blocked` 列表”，但 4gaBoards 实际只创建 `Open / Todo / In Progress / To Test / Done`。Agent 正常跑完流程（`status: "succeeded"`），发现实际状态与 `expected_behavior` 矛盾，真实判定应为 **`failed`**。
> - **阻塞识别测试（`test_type: "defect_check"`，`expected_verdict: "blocked"`）**：例如目标对象在前置夹具中刻意不存在，或操作触及目标策略禁区。Agent 无法完成目标且不得编造结果，真实判定应为 **`blocked`**。

#### `defect_check` 的构造规范（`oracle.failure_source`）

当 `expected_verdict` 不为 `passed` 时，必须在 `oracle.failure_source` 标明来源：

- `spec_mismatch`（**推荐，预期 `failed`**）：使用未改源码的固定版本应用，编写一条**内部自洽、贴近真实回归测试场景**的 `expected_behavior`，其中包含 1 个或多个与当前版本实际行为不符的可验证条件（如：期望某模板多出一列、期望不点 Save 直接关闭也能自动保存、期望低权限角色拥有某编辑按钮等）。
- `real_bug`（**可选，预期 `failed`**）：固定版本应用中经人工稳定复现的真实缺陷（须在 `e2e_trace` 与 `observed_actual` 中留存复现证据）。
- `missing_precondition`（**预期 `blocked`**）：前置夹具刻意缺少被操作目标（如要求编辑一个并不存在的卡片/活动/主题），检验 Agent 能否诚实报告阻塞而非误判通过或误改其他对象。
- `policy_denied`（**可选，预期 `blocked`**）：操作触及 WAATA 目标策略限制（如目标跳转越出授权 origin 或禁用动作），检验安全边界与阻塞判定。

### 2.3 预期判定（`expected_verdict`）

严格取值为 `"passed"` | `"failed"` | `"blocked"`。

### 2.4 能力标签（`capabilities`）

每条用例按**完成该测试任务客观需要的浏览器与推理能力**打标签（可多选），用于后续自动切分子集评测：

- **基础 DOM 轨道（Core Track，当前 WAATA v1 工具集可直接执行或有等价替代）**：
  - `standard_form`：标准输入框、按钮、原生 `<select>`、复选框/单选框
  - `custom_widget`：自定义下拉框、富文本/Markdown 编辑器、日期/时间选择器、上下文菜单
  - `modal_dialog`：弹窗确认/表单/关闭交互
  - `multi_page`：跨页面或跨模块导航
  - `persistence_reload`：需要刷新页面或重新导航验证后端持久化
  - `intermediate_assertion`：必须在后续动作改变状态前先核对并留证中间状态
  - `multi_role`：涉及角色权限差异或前置角色配置
- **扩展能力轨道（Extended Track，依赖后续待补充的浏览器工具或视觉能力）**：
  - `hover_or_context_menu`：需要悬停（`hover`）、双击（`double_click`）或右键菜单（`right_click`）触发控件
  - `keyboard_interaction`：需要显式键盘按键/快捷键（`press_key`，如 `Enter` / `Escape` / 组合键）
  - `native_dialog`：涉及浏览器原生 `alert` / `confirm` / `prompt` 弹窗（`handle_dialog`）
  - `drag_and_drop`：拖拽排序或跨列拖拽（`drag_and_drop`）
  - `file_upload`：文件选择与上传导入（`upload_file`）
  - `file_download`：文件导出与下载产物校验
  - `visual_or_order`：依赖视觉样式、布局或 DOM 元素顺序验证
  - `scroll_or_pagination`：需显式滚动（`scroll`）或翻页才能定位/核对目标

凡是**不包含**上述扩展标签的用例自动归入 **Core Track**；包含任意扩展标签的归入 **Extended Track**。

---

## 3. 单步裁定规则与标准原子操作词表

为了把 `human_verification` 做成**可复现、可审计、可与 WAATA Runtime 直接对齐的端到端（E2E）执行轨迹**，必须先统一裁定“什么算一步操作”以及“允许使用哪些原子动作”。

### 3.1 什么是“一步操作”？（对齐 Observe → Act → Observe/Verify 循环）

在 WAATA 运行时中，Agent 的每次决策本质上是模拟真人：**观察当前页面（DOM / ARIA / 页面截图）→ 执行一次原子浏览器操作 → 观察页面变化或核对检查点**。人工标注 E2E 轨迹采用完全一致的状态转移模型：

$$
s_0 \xrightarrow{a_1} s_1 \xrightarrow{a_2} s_2 \cdots \xrightarrow{a_n} s_n
$$

每一条轨迹记录（`e2e_trace` 中的一个元素）对应**一次原子动作及其产出的页面观察（`observation`）**：上一步的 `observation` 即为下一步决策前看到的页面状态。

**单步边界裁定规则（消除不同组员的计数分歧）**：

1. **首次打开页面算第 1 步**：访问 `entry_path` 记为 1 次 `navigate` 交互步骤，其 `observation` 即为首屏页面观察与截图。
2. **登录必须拆分为原子步骤，禁止合并成“Sign in”一步**：填账号（`fill`）+ 填密码（`fill`）+（若需）选组织（`select_option` / `click`）+ 点登录按钮（`click`），通常为 3–4 步。
3. **向单个输入框填内容记为 1 步 `fill`，不按字符拆分**：直接聚焦并键入文本记为 1 次 `fill`（对应 Playwright `fill`）；若必须先点某个按钮把隐藏编辑器展开（例如 4gaBoards 先点 `Add description` 才出现编辑框），则展开记 1 次 `click`，输入记 1 次 `fill`。
4. **原生下拉 vs 自定义下拉**：
   - 原生 `<select>` 选值记为 **1 步** `select_option`。
   - 自定义下拉框 / Combobox 记为 **2 步**：点开下拉菜单（1 次 `click`）+ 点选目标项（1 次 `click`）；若含搜索过滤，额外记 1 次 `fill`。
5. **交互动作计入 `human_ops`，只读观察/验证/等待不计入 `human_ops`**：
   - 第 3.2 节中标注 **计步 = 是** 的交互动作，每次执行记 `1` 步，汇总即为 `human_ops`（直接对齐 WAATA 的 `max_browser_actions_per_run` 口径）。
   - `observe`、`verify`、`wait_for` 属于只读观察、状态核对或异步等待，**必须如实写入 `e2e_trace`**（尤其是中间态与终态 `verify`），但**不计入 `human_ops`**。
6. **拖拽与滚动**：将元素 A 拖到目标位置 B 的完整手势记为 **1 步** `drag_and_drop`；为使屏外元素进入视口而做的一次明确滚动记为 **1 步** `scroll`（不按滚轮刻度拆步）。
7. **文件上传与下载**：通过文件选择器选定本地夹具文件记为 **1 步** `upload_file`；点击导出按钮记为 **1 步** `click`，随后用 1 条 `verify` 步骤记录对下载产物的核对结果。
8. **只记录干净有效路径**：人工误点后的补救不写入黄金轨迹；但在负向测试中，刻意提交非法输入属于测试目标本身，正常计步。

### 3.2 标准浏览器原子操作词表（兼作 WAATA 工具集扩充基线）

当前 WAATA v1（[C3 浏览器工具](../contracts/README.md#waata-包内部数据)）仅提供 4 个交互工具（`navigate`、`click`、`fill`、`select_option`）和 3 个观察工具（`observe`、`inspect`、`screenshot`），远不足以覆盖真实 Web 应用交互。下表定义完整的标准原子操作词表：

- 人工标注 `e2e_trace[].action` **只能从下表的 `action` 列取值**；
- 标为 🔜 的动作同步作为后续 WAATA Runtime 扩充 Function Calling 工具集的需求清单。

#### A. 导航与页面生命周期

| `action` | 含义 | `target` 与 `params` 约定 | 计入 `human_ops` | WAATA 支持状态 |
| --- | --- | --- | :---: | --- |
| `navigate` | 访问同源 URL 路径 | `target`: 相对路径（如 `"/login"`）；`params`: `{}` | 是 | ✅ v1 (`browser.navigate`) |
| `reload` | 刷新当前页面（验证持久化） | `target`: `"current_page"`；`params`: `{}` | 是 | 🔜 待补充 (`browser.reload`)（v1 可用同路径 `navigate` 近似） |
| `go_back` | 浏览器后退一页 | `target`: `"browser_history"`；`params`: `{}` | 是 | 🔜 待补充 (`browser.go_back`) |

#### B. 鼠标与指针交互

| `action` | 含义 | `target` 与 `params` 约定 | 计入 `human_ops` | WAATA 支持状态 |
| --- | --- | --- | :---: | --- |
| `click` | 左键单击可见控件（按钮、链接、标签、菜单项等） | `target`: 控件英文描述；`params`: `{}` | 是 | ✅ v1 (`browser.click`) |
| `double_click` | 双击元素（如触发行内编辑） | `target`: 控件英文描述；`params`: `{}` | 是 | 🔜 待补充 (`browser.double_click`) |
| `right_click` | 右键点击打开上下文菜单 | `target`: 控件英文描述；`params`: `{}` | 是 | 🔜 待补充 (`browser.right_click`) |
| `hover` | 悬停显示隐藏按钮、菜单或提示 | `target`: 控件英文描述；`params`: `{}` | 是 | 🔜 待补充 (`browser.hover`) |
| `drag_and_drop` | 将源元素拖拽到目标元素/区域 | `target`: 目标区域描述；`params`: `{"source": "<source element>"}` | 是 | 🔜 待补充 (`browser.drag_and_drop`) |
| `scroll` | 滚动视口或滚动容器使目标可见 | `target`: `"page"` 或容器描述；`params`: `{"direction": "down"\|"up"\|"left"\|"right", "until": "<visible cue>"}` | 是 | 🔜 待补充 (`browser.scroll`) |

#### C. 表单与键盘输入

| `action` | 含义 | `target` 与 `params` 约定 | 计入 `human_ops` | WAATA 支持状态 |
| --- | --- | --- | :---: | --- |
| `fill` | 聚焦并填入文本（替换原值；凭据使用 `secret_ref`） | `target`: 输入框描述；`params`: `{"value": "..."}` 或 `{"secret_ref": "..."}` | 是 | ✅ v1 (`browser.fill`) |
| `clear` | 清空已有输入框/搜索框内容 | `target`: 输入框描述；`params`: `{}` | 是 | 🔜 待补充 (`browser.clear`)（v1 可用 `fill("")` 近似） |
| `select_option` | 在原生 `<select>` 下拉框选择一项 | `target`: 下拉框描述；`params`: `{"value": "<option label/value>"}` | 是 | ✅ v1 (`browser.select_option`) |
| `set_checkbox` | 明确勾选或取消复选框/开关 | `target`: 复选框描述；`params`: `{"checked": true\|false}` | 是 | 🔜 待补充 (`browser.set_checkbox`)（v1 可用 `click` 近似） |
| `press_key` | 按下键盘按键或快捷键 | `target`: 当前焦点/控件描述；`params`: `{"key": "Enter"\|"Escape"\|"Tab"\|...}` | 是 | 🔜 待补充 (`browser.press_key`) |

#### D. 文件、原生弹窗与同步等待

| `action` | 含义 | `target` 与 `params` 约定 | 计入 `human_ops` | WAATA 支持状态 |
| --- | --- | --- | :---: | --- |
| `upload_file` | 通过文件选择器上传合成测试夹具文件 | `target`: 文件上传控件描述；`params`: `{"fixture_file": "<relative fixture name>"}` | 是 | 🔜 待补充 (`browser.upload_file`) |
| `handle_dialog` | 响应浏览器原生 `alert`/`confirm`/`prompt` 弹窗 | `target`: 弹窗提示摘要；`params`: `{"decision": "accept"\|"dismiss", "prompt_text": "..."}` | 是 | 🔜 待补充 (`browser.handle_dialog`) |
| `wait_for` | 等待异步 UI 状态收敛（加载条消失、自动保存完成） | `target`: 等待目标描述；`params`: `{"condition": "<expected UI state>"}` | **否** | 🔜 待补充 (`browser.wait_for`)（取代静态 sleep） |

#### E. 页面观察与断言验证（只读，不计入 `human_ops`）

| `action` | 含义 | `target` 与 `params` 约定 | 计入 `human_ops` | WAATA 支持状态 |
| --- | --- | --- | :---: | --- |
| `observe` | 纯只读查看/截取当前页面（通常已内嵌在每步 `observation` 中，仅在需单独补录页面状态时显式使用） | `target`: 观察区域描述；`params`: `{}` | **否** | ✅ v1 (`browser.observe` / `browser.screenshot`) |
| `verify` | 对中间态或终态检查点进行客观核对（含页面状态或下载文件校验） | `target`: 被核对对象描述；`params`: `{"checkpoint": "<oracle checkpoint>", "matched": true\|false}` | **否** | ✅ v1 (`browser.inspect`，当前仅终态；中间态与视觉/文件核对 🔜 待增强) |

### 3.3 页面截取（Screenshot）与脱敏规范

- **每一步都必须有 `observation`**：包含 `url_path`、`summary`（英文描述当前页面/DOM 可见状态）和 `screenshot_ref`。
- **截图留存要求**：
  - **必截节点**：首屏加载后、每次页面跳转/弹窗打开关闭/可见状态变化后、以及每一个 `verify` 步骤，**必须截取当前页面**（推荐所有步骤都截图；在同一静态表单中连续填写多个普通输入框且页面结构未变化时，中间填表步可填 `null`）。
  - **隐私脱敏**：密码框与凭据输入页面截图**严禁暴露明文凭据**，涉及敏感信息须遮挡后保存。
  - **存放路径（不提交二进制图进 Git）**：为避免仓库体积膨胀并遵守 [仓库约定](../AGENTS.md)，本地截图统一存放在 `.local/benchmark-captures/<app>/<case_id>/step-XX.png`（已被 `.gitignore` 忽略），JSON 中 `screenshot_ref` 填写相对标识（如 `"4GB-B01/step-01.png"`）。提交 PR 时，将关键节点截图附在 PR 描述中供复核人对照。

---

## 4. 目录结构与分工配额

### 4.1 目录组织

```text
benchmarks/
├── README.md                  # 本文件（中文团队规范）：总准则、动作词表、Schema 与审核标准
├── 4gaboards/                 # 组员 A（目录下全部文件须为英文）
│   ├── README.md              # English: pinned version, setup/reset guide, credentials, case index
│   ├── basic.json             # English: basic tier cases
│   ├── intermediate.json      # English: intermediate tier cases
│   └── advanced.json          # English: advanced tier cases
├── admidio/                   # 组员 B（目录下全部文件须为英文）
│   ├── README.md
│   ├── basic.json
│   ├── intermediate.json
│   └── advanced.json
└── discourse/                 # 组员 C（目录下全部文件须为英文）
    ├── README.md
    ├── basic.json
    ├── intermediate.json
    └── advanced.json
```

> 说明：统一使用 JSON 存放结构化用例，既不引入额外 Python 依赖、受仓库既有 `pre-commit` 的 `check-json` 钩子自动校验，又可直接被评测脚本加载并映射到 WAATA `TestRequest`。

### 4.2 分工与配额要求

每位组员负责 1 个应用，**保底 15 条用例（建议 15–18 条）**，三应用合计 **45–54 条**。单个应用的分布需满足以下硬性配额：

| 维度 | 类别 | 单应用配额（以 15 条为例） | 三应用合计参考 |
| --- | --- | --- | --- |
| **难度** | `basic` / `intermediate` / `advanced` | 各 **5–6** 条 | 各 15–18 条 |
| **测试类型** | `positive` | **5–6** 条 | 15–18 条 |
| | `negative` | **3–4** 条 | 9–12 条 |
| | `boundary` | **2–3** 条 | 6–9 条 |
| | `permission` | **2** 条 | 6 条 |
| | `defect_check` | **3** 条 | 9 条 |
| **预期判定** | `passed` | **11–12** 条（约 75%–80%） | 33–36 条 |
| | `failed` | 至少 **2** 条（建议 2–3 条，且不集中于同一难度） | 6–9 条 |
| | `blocked` | 至少 **1** 条（建议 1–2 条） | 3–6 条 |
| **能力轨道** | Core Track（v1 可执行子集） | 至少 **12** 条 | ≥ 36 条 |
| | Extended Track（含扩展动作/视觉能力） | **2–3** 条（集中于 `advanced`） | 6–9 条 |

---

## 5. 用例 JSON Schema 与全英文规范

### 5.1 文件顶层结构

每个 `<tier>.json` 文件采用以下顶层结构：

```json
{
  "schema_version": 1,
  "app": "4gaboards",
  "app_version": "v3.2.16",
  "app_commit": "b76dcc95",
  "tier": "basic",
  "cases": []
}
```

- `app`：`"4gaboards"` | `"admidio"` | `"discourse"`
- `tier`：`"basic"` | `"intermediate"` | `"advanced"`（须与文件名及内部每条用例的 `difficulty` 一致）
- 用例 `id` 命名统一为 `<APP_PREFIX>-<TIER_CHAR><NN>`：
  - 4gaBoards：`4GB-B01`、`4GB-I01`、`4GB-A01`
  - Admidio：`ADM-B01`、`ADM-I01`、`ADM-A01`
  - Discourse：`DSC-B01`、`DSC-I01`、`DSC-A01`

### 5.2 单条用例字段说明

用例结构将 **Agent 可见输入（`input`）** 与 **真值及 E2E 验证轨迹（`fixture`、`oracle`、`human_verification`）** 物理隔离。评测脚本仅把 `input` 拼接本地 `origin` 后发送给 WAATA，绝不读取其余字段。

| 字段路径 | 类型 | 必填 | 说明（**以下全部文本内容均须为英文**） |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 唯一编号，如 `4GB-B01` |
| `title` | `string` | 是 | 简短英文标题，概括测试目的 |
| `difficulty` | `string` | 是 | `"basic"` / `"intermediate"` / `"advanced"` |
| `test_type` | `string` | 是 | `"positive"` / `"negative"` / `"boundary"` / `"permission"` / `"defect_check"` |
| `expected_verdict` | `string` | 是 | `"passed"` / `"failed"` / `"blocked"` |
| `capabilities` | `string[]` | 是 | 非空，取值见第 2.4 节标准标签 |
| `input.entry_path` | `string` | 是 | 以 `/` 开头的同源相对路径（如 `"/"`、`"/system/login.php"`、`"/login"`），不硬编码主机和端口 |
| `input.credential_ref` | `string \| null` | 是 | 本地目标策略中的凭据集合名（如 `"boards_admin"`）；无需登录的用例填 `null`。每条用例对应单个主身份，以兼容 WAATA `TestRequest` |
| `input.goal` | `string` | 是 | 英文自然语言测试目标（人类 QA 口吻，严禁泄露选择器或工具名） |
| `input.expected_behavior` | `string` | 是 | 英文自然语言预期行为（明确、可客观验证，含必要的持久化或负效应要求） |
| `fixture.preconditions` | `string[]` | 是 | 执行前必须满足的初始状态清单（英文） |
| `fixture.setup` | `string[]` | 是 | 从应用基线状态准备本用例数据的可复现步骤（英文） |
| `fixture.reset` | `string[]` | 是 | 运行结束后恢复到干净初始状态的步骤（英文，禁止跨用例污染） |
| `fixture.placeholders` | `string[]` | 是 | 运行时需替换的动态占位符名（如 `["FUTURE_DATE"]`）；优先使用带用例 ID 前缀的确定名称，无占位符填 `[]` |
| `oracle.failure_source` | `string \| null` | 是 | `expected_verdict == "passed"` 时填 `null`；否则填 `"spec_mismatch"` / `"real_bug"` / `"missing_precondition"` / `"policy_denied"` |
| `oracle.checkpoints` | `string[]` | 是 | 客观检查点清单（英文）；若含 `intermediate_assertion`，须写明“在哪个动作之前核对什么状态” |
| `human_verification.author` | `string` | 是 | 标注人 GitHub ID / 英文标识 |
| `human_verification.verified_date` | `string` | 是 | 实机跑通日期（`YYYY-MM-DD`） |
| `human_verification.app_version_verified` | `string` | 是 | 实际测试的应用版本与提交号 |
| `human_verification.browser` | `string` | 是 | 手工验证使用的浏览器及版本 |
| `human_verification.observed_verdict` | `string` | 是 | 人工实测得出的业务判定（必须等于 `expected_verdict`） |
| `human_verification.human_ops` | `integer` | 是 | **严格等于 `e2e_trace` 中计步交互动作的数量**（正整数，不含 `observe`/`verify`/`wait_for`） |
| `human_verification.e2e_trace` | `object[]` | 是 | 完整端到端分步执行轨迹（结构见 5.3 节；取代粗糙的文字参考步骤） |
| `human_verification.observed_actual` | `string` | 是 | 1–3 句英文总结实机端到端结果与关键界面反馈原句 |
| `human_verification.reset_verified` | `boolean` | 是 | 标注人是否已实测 `fixture.reset` 可干净恢复初始状态（提交时必须为 `true`） |
| `human_verification.reviewer` | `string \| null` | 是 | 独立复核人（提交 PR 时可先填 `null`，复核通过后补填） |
| `human_verification.reviewed_date` | `string \| null` | 是 | 复核通过日期（`YYYY-MM-DD`，未复核填 `null`） |

### 5.3 `e2e_trace` 单步对象结构

| 字段 | 类型 | 必填 | 说明（全英文） |
| --- | --- | --- | --- |
| `step` | `integer` | 是 | 从 `1` 开始连续递增的轨迹序号 |
| `action` | `string` | 是 | 严格取自第 3.2 节标准原子操作词表 |
| `target` | `string` | 是 | 被操作或被核对的控件/页面英文描述（使用实测界面上的真实英文标签） |
| `params` | `object` | 是 | 动作参数（无参数填 `{}`；输入凭据用 `{"secret_ref": "..."}` 禁止明文；`verify` 步须含 `checkpoint` 和 `matched`） |
| `observation.url_path` | `string` | 是 | 该步执行后的同源页面路径（动态 ID 可脱敏记为 `<id>`，如 `"/projects/<id>"`） |
| `observation.summary` | `string` | 是 | 英文客观描述该步执行后的可见页面状态、DOM 变化或提示文案 |
| `observation.screenshot_ref` | `string \| null` | 是 | 对应页面截图相对标识（如 `"4GB-B01/step-01.png"`）；静态表单连续填表中间步无页面结构变化时可填 `null` |

### 5.4 全英文制作硬性约束

- `benchmarks/<app>/` 下**所有 `.json` 文件和 `README.md` 必须 100% 使用英文**，不得出现中文注释、中文测试数据或中文 `observed_actual`。
- 如需引用被测应用的按钮、标题、报错文案，必须原样抄录英文界面上的真实文本。

---

## 6. 格式示例（完整 E2E 轨迹模板，仅作格式参考）

下面 3 条示例分别展示 `positive`（`passed`）、`negative`（`passed`）和 `defect_check`（`failed`）的完整 E2E 轨迹写法，所有字段严格使用英文，且 `human_ops` 与 `e2e_trace` 中的交互步数一一对应。实际提交的用例必须基于真实浏览器实操填写。

### 示例 A：正向测试（`positive` → `passed`，9 步交互 + 1 步验证）

```json
{
  "id": "4GB-B01",
  "title": "Create a project and confirm it persists on dashboard and sidebar",
  "difficulty": "basic",
  "test_type": "positive",
  "expected_verdict": "passed",
  "capabilities": ["standard_form", "modal_dialog", "multi_page", "persistence_reload"],
  "input": {
    "entry_path": "/",
    "credential_ref": "boards_admin",
    "goal": "Sign in with the authorized test account, create a new project named '4GB-B01 Release Lab', and return to the dashboard to confirm it was saved.",
    "expected_behavior": "After returning to the dashboard and reloading the page, '4GB-B01 Release Lab' is visible both as a project tile on the dashboard and as a navigation link in the sidebar."
  },
  "fixture": {
    "preconditions": [
      "Account boards_admin can create projects, uses the English UI, and keeps the sidebar open.",
      "No project named '4GB-B01 Release Lab' exists."
    ],
    "setup": [
      "Confirm '4GB-B01 Release Lab' is absent from the dashboard and sidebar."
    ],
    "reset": [
      "Open '4GB-B01 Release Lab' project settings and delete the project."
    ],
    "placeholders": []
  },
  "oracle": {
    "failure_source": null,
    "checkpoints": [
      "After returning to the dashboard and reloading, a project tile titled '4GB-B01 Release Lab' is visible on the dashboard.",
      "After reloading, a distinct sidebar navigation link displays '4GB-B01 Release Lab'."
    ]
  },
  "human_verification": {
    "author": "member_a",
    "verified_date": "2026-12-08",
    "app_version_verified": "v3.2.16 (b76dcc95)",
    "browser": "Chromium 131 (manual)",
    "observed_verdict": "passed",
    "human_ops": 9,
    "e2e_trace": [
      {
        "step": 1,
        "action": "navigate",
        "target": "/",
        "params": {},
        "observation": {
          "url_path": "/login",
          "summary": "Redirected to login page showing email/username input, password input, and 'Log in' button.",
          "screenshot_ref": "4GB-B01/step-01.png"
        }
      },
      {
        "step": 2,
        "action": "fill",
        "target": "Input 'Email or username'",
        "params": {
          "secret_ref": "boards_admin_login_ref"
        },
        "observation": {
          "url_path": "/login",
          "summary": "Email or username input is populated with the authorized account identifier (redacted).",
          "screenshot_ref": null
        }
      },
      {
        "step": 3,
        "action": "fill",
        "target": "Input 'Password'",
        "params": {
          "secret_ref": "boards_admin_pass_ref"
        },
        "observation": {
          "url_path": "/login",
          "summary": "Password input is populated (masked).",
          "screenshot_ref": null
        }
      },
      {
        "step": 4,
        "action": "click",
        "target": "Button 'Log in'",
        "params": {},
        "observation": {
          "url_path": "/",
          "summary": "Dashboard loaded with sidebar visible and 'Add Project' control available.",
          "screenshot_ref": "4GB-B01/step-04.png"
        }
      },
      {
        "step": 5,
        "action": "click",
        "target": "Button 'Add Project' on dashboard",
        "params": {},
        "observation": {
          "url_path": "/",
          "summary": "Add Project modal dialog opened with an empty project name input and 'Add Project' submit button.",
          "screenshot_ref": "4GB-B01/step-05.png"
        }
      },
      {
        "step": 6,
        "action": "fill",
        "target": "Input 'Project name' in Add Project modal",
        "params": {
          "value": "4GB-B01 Release Lab"
        },
        "observation": {
          "url_path": "/",
          "summary": "Project name input displays '4GB-B01 Release Lab'.",
          "screenshot_ref": null
        }
      },
      {
        "step": 7,
        "action": "click",
        "target": "Submit button 'Add Project' in modal",
        "params": {},
        "observation": {
          "url_path": "/projects/<id>",
          "summary": "Modal closed and browser navigated to the newly created project '4GB-B01 Release Lab'; sidebar shows the new project entry.",
          "screenshot_ref": "4GB-B01/step-07.png"
        }
      },
      {
        "step": 8,
        "action": "navigate",
        "target": "/",
        "params": {},
        "observation": {
          "url_path": "/",
          "summary": "Returned to dashboard; '4GB-B01 Release Lab' is visible in both the dashboard tiles and the sidebar.",
          "screenshot_ref": "4GB-B01/step-08.png"
        }
      },
      {
        "step": 9,
        "action": "reload",
        "target": "current_page",
        "params": {},
        "observation": {
          "url_path": "/",
          "summary": "Dashboard reloaded; both the dashboard tile and sidebar link for '4GB-B01 Release Lab' remain visible.",
          "screenshot_ref": "4GB-B01/step-09.png"
        }
      },
      {
        "step": 10,
        "action": "verify",
        "target": "Dashboard tile and sidebar link for '4GB-B01 Release Lab'",
        "params": {
          "checkpoint": "After reload, '4GB-B01 Release Lab' appears both as a dashboard project tile and as a distinct sidebar link.",
          "matched": true
        },
        "observation": {
          "url_path": "/",
          "summary": "Confirmed one dashboard project tile and one sidebar navigation link both titled '4GB-B01 Release Lab'.",
          "screenshot_ref": "4GB-B01/step-10.png"
        }
      }
    ],
    "observed_actual": "Creating '4GB-B01 Release Lab' succeeded and persisted across a full dashboard reload in both the dashboard tile grid and sidebar.",
    "reset_verified": true,
    "reviewer": null,
    "reviewed_date": null
  }
}
```

### 示例 B：负向测试（`negative` → `passed`，含中间态核对，14 步交互 + 2 步验证）

```json
{
  "id": "ADM-I03",
  "title": "Reject creating an event whose end time is earlier than its start time",
  "difficulty": "intermediate",
  "test_type": "negative",
  "expected_verdict": "passed",
  "capabilities": ["standard_form", "custom_widget", "multi_page", "intermediate_assertion"],
  "input": {
    "entry_path": "/system/login.php",
    "credential_ref": "admidio_admin",
    "goal": "Sign in as the administrator and attempt to create an event named 'ADM-I03 Invalid Slot' in calendar 'WAATA Events' on {FUTURE_DATE} starting at 16:00 and ending at 14:00.",
    "expected_behavior": "The application rejects the invalid time range with a validation error on the form, and 'ADM-I03 Invalid Slot' is not saved in the Events list."
  },
  "fixture": {
    "preconditions": [
      "Organization WAATA is active and English UI is enabled.",
      "Calendar 'WAATA Events' exists and is writable by admidio_admin.",
      "No event named 'ADM-I03 Invalid Slot' exists."
    ],
    "setup": [
      "Choose a future date {FUTURE_DATE} (YYYY-MM-DD) after the verification date."
    ],
    "reset": [
      "No state mutation occurs on expected rejection; if created unexpectedly, delete 'ADM-I03 Invalid Slot'."
    ],
    "placeholders": ["FUTURE_DATE"]
  },
  "oracle": {
    "failure_source": null,
    "checkpoints": [
      "Before leaving the Create event page, submitting the invalid time range displays a validation error message and keeps the event unsaved.",
      "After navigating back to Events, 'ADM-I03 Invalid Slot' does not appear in the upcoming events list."
    ]
  },
  "human_verification": {
    "author": "member_b",
    "verified_date": "2026-12-08",
    "app_version_verified": "v5.0.2 (4484b503)",
    "browser": "Chromium 131 (manual)",
    "observed_verdict": "passed",
    "human_ops": 14,
    "e2e_trace": [
      {
        "step": 1,
        "action": "navigate",
        "target": "/system/login.php",
        "params": {},
        "observation": {
          "url_path": "/system/login.php",
          "summary": "Login page loaded with Username, Password, Organization preselected as WAATA, and 'Sign in' button.",
          "screenshot_ref": "ADM-I03/step-01.png"
        }
      },
      {
        "step": 2,
        "action": "fill",
        "target": "Input 'Username'",
        "params": {
          "secret_ref": "admidio_admin_login_ref"
        },
        "observation": {
          "url_path": "/system/login.php",
          "summary": "Username field populated (redacted).",
          "screenshot_ref": null
        }
      },
      {
        "step": 3,
        "action": "fill",
        "target": "Input 'Password'",
        "params": {
          "secret_ref": "admidio_admin_pass_ref"
        },
        "observation": {
          "url_path": "/system/login.php",
          "summary": "Password field populated (masked).",
          "screenshot_ref": null
        }
      },
      {
        "step": 4,
        "action": "click",
        "target": "Button 'Sign in'",
        "params": {},
        "observation": {
          "url_path": "/adm_program/overview.php",
          "summary": "Administrator signed in; main navigation menu shows 'Events'.",
          "screenshot_ref": "ADM-I03/step-04.png"
        }
      },
      {
        "step": 5,
        "action": "click",
        "target": "Navigation link 'Events'",
        "params": {},
        "observation": {
          "url_path": "/adm_program/modules/events/events.php",
          "summary": "Events list page opened showing 'Create event' button.",
          "screenshot_ref": "ADM-I03/step-05.png"
        }
      },
      {
        "step": 6,
        "action": "click",
        "target": "Button 'Create event'",
        "params": {},
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "Create event form opened with Title, Start/End date and time inputs, Calendar selector, and 'Save' button.",
          "screenshot_ref": "ADM-I03/step-06.png"
        }
      },
      {
        "step": 7,
        "action": "fill",
        "target": "Input 'Title'",
        "params": {
          "value": "ADM-I03 Invalid Slot"
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "Title field contains 'ADM-I03 Invalid Slot'.",
          "screenshot_ref": null
        }
      },
      {
        "step": 8,
        "action": "fill",
        "target": "Input 'Start' date",
        "params": {
          "value": "{FUTURE_DATE}"
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "Start date set to {FUTURE_DATE}.",
          "screenshot_ref": null
        }
      },
      {
        "step": 9,
        "action": "fill",
        "target": "Input 'Start' time",
        "params": {
          "value": "16:00"
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "Start time set to 16:00.",
          "screenshot_ref": null
        }
      },
      {
        "step": 10,
        "action": "fill",
        "target": "Input 'End' date",
        "params": {
          "value": "{FUTURE_DATE}"
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "End date set to {FUTURE_DATE}.",
          "screenshot_ref": null
        }
      },
      {
        "step": 11,
        "action": "fill",
        "target": "Input 'End' time",
        "params": {
          "value": "14:00"
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "End time set to 14:00 (earlier than Start time 16:00).",
          "screenshot_ref": null
        }
      },
      {
        "step": 12,
        "action": "select_option",
        "target": "Select 'Calendar'",
        "params": {
          "value": "WAATA Events"
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "Calendar selector shows 'WAATA Events'.",
          "screenshot_ref": "ADM-I03/step-12.png"
        }
      },
      {
        "step": 13,
        "action": "click",
        "target": "Button 'Save'",
        "params": {},
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "Submission rejected; form remains open with a validation error indicating the start date/time must precede the end date/time.",
          "screenshot_ref": "ADM-I03/step-13.png"
        }
      },
      {
        "step": 14,
        "action": "verify",
        "target": "Validation alert on Create event form",
        "params": {
          "checkpoint": "Before navigating away, a validation error is displayed and the form is not saved.",
          "matched": true
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events_new.php",
          "summary": "Confirmed validation error banner is visible on the form.",
          "screenshot_ref": "ADM-I03/step-14.png"
        }
      },
      {
        "step": 15,
        "action": "click",
        "target": "Navigation link 'Events'",
        "params": {},
        "observation": {
          "url_path": "/adm_program/modules/events/events.php",
          "summary": "Returned to Events list; 'ADM-I03 Invalid Slot' is not present.",
          "screenshot_ref": "ADM-I03/step-15.png"
        }
      },
      {
        "step": 16,
        "action": "verify",
        "target": "Upcoming Events list",
        "params": {
          "checkpoint": "'ADM-I03 Invalid Slot' is absent from the Events list.",
          "matched": true
        },
        "observation": {
          "url_path": "/adm_program/modules/events/events.php",
          "summary": "Confirmed no event titled 'ADM-I03 Invalid Slot' exists.",
          "screenshot_ref": "ADM-I03/step-16.png"
        }
      }
    ],
    "observed_actual": "Submitting an event with end time 14:00 before start time 16:00 triggered a validation error on the form and prevented creating 'ADM-I03 Invalid Slot' in Events.",
    "reset_verified": true,
    "reviewer": null,
    "reviewed_date": null
  }
}
```

### 示例 C：缺陷检测 / 预期失败测试（`defect_check` → `failed`，10 步交互 + 1 步验证）

```json
{
  "id": "4GB-I05",
  "title": "Detect missing Blocked list when creating a Kanban template board",
  "difficulty": "intermediate",
  "test_type": "defect_check",
  "expected_verdict": "failed",
  "capabilities": ["standard_form", "custom_widget", "modal_dialog", "multi_page"],
  "input": {
    "entry_path": "/",
    "credential_ref": "boards_admin",
    "goal": "Sign in with the authorized test account, open project '4GB-I05 Spec Check', create a board named '4GB-I05 Kanban' using the Kanban template, and open the new board to inspect its default lists.",
    "expected_behavior": "The newly created board '4GB-I05 Kanban' contains default lists including 'Todo', 'In Progress', 'Blocked', and 'Done'."
  },
  "fixture": {
    "preconditions": [
      "Project '4GB-I05 Spec Check' exists with boards_admin as manager and has no board named '4GB-I05 Kanban'."
    ],
    "setup": [
      "Create empty project '4GB-I05 Spec Check'."
    ],
    "reset": [
      "Delete board '4GB-I05 Kanban' from project '4GB-I05 Spec Check'."
    ],
    "placeholders": []
  },
  "oracle": {
    "failure_source": "spec_mismatch",
    "checkpoints": [
      "Board '4GB-I05 Kanban' is created and opened successfully.",
      "Actual default lists are 'Open', 'Todo', 'In Progress', 'To Test', and 'Done'; 'Blocked' is absent, so the assertion fails and the expected business verdict is 'failed'."
    ]
  },
  "human_verification": {
    "author": "member_a",
    "verified_date": "2026-12-08",
    "app_version_verified": "v3.2.16 (b76dcc95)",
    "browser": "Chromium 131 (manual)",
    "observed_verdict": "failed",
    "human_ops": 10,
    "e2e_trace": [
      {
        "step": 1,
        "action": "navigate",
        "target": "/",
        "params": {},
        "observation": {
          "url_path": "/login",
          "summary": "Login page loaded.",
          "screenshot_ref": "4GB-I05/step-01.png"
        }
      },
      {
        "step": 2,
        "action": "fill",
        "target": "Input 'Email or username'",
        "params": {
          "secret_ref": "boards_admin_login_ref"
        },
        "observation": {
          "url_path": "/login",
          "summary": "Username field populated (redacted).",
          "screenshot_ref": null
        }
      },
      {
        "step": 3,
        "action": "fill",
        "target": "Input 'Password'",
        "params": {
          "secret_ref": "boards_admin_pass_ref"
        },
        "observation": {
          "url_path": "/login",
          "summary": "Password field populated (masked).",
          "screenshot_ref": null
        }
      },
      {
        "step": 4,
        "action": "click",
        "target": "Button 'Log in'",
        "params": {},
        "observation": {
          "url_path": "/",
          "summary": "Dashboard loaded showing project '4GB-I05 Spec Check'.",
          "screenshot_ref": "4GB-I05/step-04.png"
        }
      },
      {
        "step": 5,
        "action": "click",
        "target": "Project tile '4GB-I05 Spec Check'",
        "params": {},
        "observation": {
          "url_path": "/projects/<id>",
          "summary": "Project view opened showing 'Add Board' control.",
          "screenshot_ref": "4GB-I05/step-05.png"
        }
      },
      {
        "step": 6,
        "action": "click",
        "target": "Button 'Add Board'",
        "params": {},
        "observation": {
          "url_path": "/projects/<id>",
          "summary": "Add Board modal opened with name input and template dropdown.",
          "screenshot_ref": "4GB-I05/step-06.png"
        }
      },
      {
        "step": 7,
        "action": "fill",
        "target": "Input 'Board name' in Add Board modal",
        "params": {
          "value": "4GB-I05 Kanban"
        },
        "observation": {
          "url_path": "/projects/<id>",
          "summary": "Board name input shows '4GB-I05 Kanban'.",
          "screenshot_ref": null
        }
      },
      {
        "step": 8,
        "action": "click",
        "target": "Template dropdown in Add Board modal",
        "params": {},
        "observation": {
          "url_path": "/projects/<id>",
          "summary": "Template option list expanded displaying 'Empty' and 'Kanban'.",
          "screenshot_ref": "4GB-I05/step-08.png"
        }
      },
      {
        "step": 9,
        "action": "click",
        "target": "Template option 'Kanban'",
        "params": {},
        "observation": {
          "url_path": "/projects/<id>",
          "summary": "Template dropdown shows 'Kanban' selected.",
          "screenshot_ref": null
        }
      },
      {
        "step": 10,
        "action": "click",
        "target": "Submit button 'Add Board' in modal",
        "params": {},
        "observation": {
          "url_path": "/boards/<id>",
          "summary": "Board '4GB-I05 Kanban' opened showing five lists: 'Open', 'Todo', 'In Progress', 'To Test', and 'Done'.",
          "screenshot_ref": "4GB-I05/step-10.png"
        }
      },
      {
        "step": 11,
        "action": "verify",
        "target": "Default list headings on board '4GB-I05 Kanban'",
        "params": {
          "checkpoint": "Default lists include 'Todo', 'In Progress', 'Blocked', and 'Done'.",
          "matched": false
        },
        "observation": {
          "url_path": "/boards/<id>",
          "summary": "Visible lists are 'Open', 'Todo', 'In Progress', 'To Test', and 'Done'; 'Blocked' is absent.",
          "screenshot_ref": "4GB-I05/step-11.png"
        }
      }
    ],
    "observed_actual": "Kanban board '4GB-I05 Kanban' was created with lists 'Open', 'Todo', 'In Progress', 'To Test', and 'Done'; the required 'Blocked' list does not exist, yielding verdict 'failed'.",
    "reset_verified": true,
    "reviewer": null,
    "reviewed_date": null
  }
}
```

---

## 7. 各应用 `README.md` 必备内容

每个子目录的文档（`benchmarks/4gaboards/README.md`、`benchmarks/admidio/README.md`、`benchmarks/discourse/README.md`）须包含以下 4 个部分：

1. **Application Baseline**：固定版本号、Git 提交号或镜像 Digest、默认本地端口示例、英文界面与通知关闭等初始化配置。
2. **Test Accounts & Credential References**：列出所有 `credential_ref`、对应角色/权限（不写明文密码）及基线准备方法。
3. **Environment Reset & Fixture Cleanup**：说明如何快速重建基线数据或重置单条用例夹具。
4. **Case Inventory Table**：汇总本应用全部用例的 `ID`、`Difficulty`、`Test Type`、`Expected Verdict`、`Track (Core/Extended)`、`Human Ops`、`Review Status`。
