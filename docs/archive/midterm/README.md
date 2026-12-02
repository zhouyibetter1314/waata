# 中期考核归档

归档记录考核时的站点版本、原始 Run 判定、独立复核和失败批次。当前实现与验收要求见[本地验收](../../04-acceptance.md)及[跨模块契约](../../../contracts/README.md)。

| 站点 | 考核结果 | 材料 |
| --- | --- | --- |
| 4gaBoards | B01–B10 均有真实模型业务操作通过记录，包含多轮和单请求模式。B11–B13 的通过来自真实模型生成计划与本地 Playwright 执行，采用混合验收。 | [提交说明](4gaboards-submission.md) · [汇报](4gaboards-midterm.md) · [演示表](4gaboards-demo.md) · [结果](4gaboards-summary.md) · [联调](4gaboards-integration.md) · [证据](evidence/4gaboards/README.md) |
| Discourse | DC-01–DC-11 均有业务结果复核证据。11 条代表 Run 中，10 条原判定为 `passed`，DC-08 保留原判定 `failed`，独立复核确认当次业务结果符合预期。 | [结果](discourse-summary.md) · [联调](discourse-integration.md) · [证据](evidence/discourse/README.md) · [演示视频](evidence/discourse/VIDEO.md) |

本机 Run 链接和 `.local/` 路径指向当时环境。仓库内保留可直接浏览的代表证据。后续可自行部署站点并准备新夹具，按手工场景生成新的 Run ID 和证据。[场景手册](../../../examples/README.md)
