# 测试集

按应用分为 [4gaBoards](4gaboards/)、[Admidio](admidio/) 和 [Discourse](discourse/)。每个应用按难度分为 `basic.json`、`intermediate.json` 和 `advanced.json`，每份 5 条用例，共 45 条。

每份文件的 `cases` 数组按用例 ID 组织。运行时只向 Agent 提供 `input`。`fixture` 说明数据准备与清理，`oracle` 列出检查点，`human_verification` 保存参考轨迹和验证结果。
