# waata

waata 是一款在本机运行的浏览器功能测试工具。输入授权站点、自然语言测试目标和预期行为，agent 会通过 Playwright 操作 Chromium。桌面窗口显示运行进度、检查结果、截图和测试报告。

## 在 Linux 上开发

准备 Node.js 24（含 npm）和 Linux 图形会话。在仓库根目录运行：

```sh
npm ci
npm run dev
```

Playwright 默认在 `~/.cache/ms-playwright` 查找被测 Chromium。通过 Python Playwright 下载的浏览器只要版本匹配，就能直接复用。首次安装或升级后缺少匹配版本时，运行 `npx playwright install chromium`。如果还缺 Linux 系统依赖，运行 `npx playwright install --with-deps chromium`。

1. 打开 **环境与设置**，填写 OpenAI 兼容 API 的地址、模型名和服务商要求的 API 密钥。地址包含服务商提供的前缀，例如 `/v1`。
2. 添加你有权测试的站点并启用所需动作。需要登录时，创建同一个凭据组，将每个字段的引用、可访问标签和值分别填写。截图默认关闭。
3. 在侧栏添加或选择项目，再通过 **新建测试** 描述要执行的操作和预期结果。也可以直接输入授权地址，发起临时测试。在“运行选项”里选择凭据组，或关闭“无头浏览器运行”以查看被测浏览器。
4. 每次提交都会打开一条测试对话。展开“执行过程”可查看各步操作，运行结束后可复查测试报告和证据。侧栏可按项目打开近期对话，也可进入完整历史。

设置和报告保存在 Electron 用户数据目录。可执行测试和证据保存在本机，选用远程模型时，模型会收到脱敏请求与必要的页面观察。旧平台的数据目录独立保存。

- [运行架构与验收](docs/README.md)
- [桌面数据契约](contracts/README.md)
- [开发检查](CONTRIBUTING.md)
