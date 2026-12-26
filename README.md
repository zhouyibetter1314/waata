# waata

waata 是一款用自然语言测试 Web 应用的 Electron 桌面工具。输入站点地址、测试目标和预期结果，Agent 会操作 Chromium，并生成附有步骤、截图和判定依据的报告。

## 在 Linux 上运行桌面版

准备 Node.js 24、npm 和图形桌面。首次运行时执行以下命令。

```sh
git clone https://github.com/zhouyibetter1314/waata.git
cd waata
npm ci
npx playwright install chromium
npm run dev
```

1. 在「设置」中添加模型，填写 OpenAI 兼容 API 地址、模型名和所需密钥，选定默认模型并保存。纯文本模型请关闭「图像理解」。
2. 在「测试站点」旁点击加号，填写站点名称和应用地址并保存。需要登录时，在站点的「管理凭据」中添加测试账号。
3. 点击站点旁的加号新建测试，填写「测试目标」和「预期结果」，按需选择一个或多个账号，点击「运行测试」。
4. 在「测试详情」中查看判定和报告，沿步骤核对页面变化。

多账号测试、报告示例和排错见[测试运行指南](docs/run-guide.md)。
