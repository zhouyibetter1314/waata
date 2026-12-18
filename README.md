# waata

waata 是一款用自然语言测试 Web 应用的 Electron 桌面工具。输入站点地址、测试目标和预期结果，Agent 会操作 Chromium，并生成附有步骤、截图和判定依据的报告。

桌面版在 `waata-desktop-dev` 开发，通过评审后合入发布分支 `main`。迁移前的 [Web 版与启动说明](https://github.com/zhouyibetter1314/waata/tree/c0e56b3c3860ae963f9d19c436b546f2bfca11e0) 保留在 Git 历史中。

## 在 Linux 上运行桌面版

准备 Node.js 24、npm 和图形桌面。首次运行时执行以下命令。

```sh
git clone -b waata-desktop-dev https://github.com/zhouyibetter1314/waata.git
cd waata
npm ci
npx playwright install chromium
npm run dev
```

1. 在 **设置** 中添加默认模型，填写 OpenAI 兼容 API 地址、模型名和所需密钥。仅支持文本的模型请关闭图像理解。
2. 添加 **测试站点**，在站点下新建会话。选择 **验证**，填写目标和预期结果，点击 **运行测试**。仅查看操作过程时可选 **探索**，无需填写预期结果。

模型会收到测试描述和页面内容，启用图像理解时还会收到截图。请使用专用测试账号。

[运行原理与示例](docs/architecture.md) · [开发与提交](CONTRIBUTING.md)
