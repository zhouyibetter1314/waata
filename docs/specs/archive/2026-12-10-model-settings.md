# `waata desktop` 项目的模型管理和调用

## 现状
- 当前项目目前通过 src/main/agent/model.ts 管理模型调用，但是这个模型调用的实现过于简单，不足以覆盖当前项目的要求；

## 变更

### 模型管理
此项目需要有一个好的模型管理方式来进行项目的管理，目前“环境与设置”中管理模型的方式可以采用，但是目前的局限是只能配置一个模型。数据库中对 `waata desktop` 模型的管理是：
```JSON
{
  "baseUrl": "https://api.deepseek.com",
  "model": "deepseek-flash",
  "apiKey": "sk-b8b72ad40a324ba2a1aff520d13781ec",
  "sites": []
}
```
有以下几点问题：
1. `sites` 字段作用不明确，我不希望将测试站点和模型进行关联；
2. 目前只支持配置一个模型，而且配置过于简单，没有考虑到模型的**思考强度**、**图像理解**等功能，比如：我现在配置的 `deepseek-flash` 模型就支持 `low`, `high`, `max` 这三种强度的思考模式，还支持图像理解。这些配置应该写入到 `waata desktop` 的模型配置中；
3. 将前端的“环境与设置”改名为“设置”，这个设置中不需要管理“授权站点”，目前只需要管理模型配置即可。

### 模型调用
- 目前只准备使用 OpenAI 格式调用 DeepSeek 的 `deepseek-v4.1-flash-1017` 模型 ，需要支持思考模式（三种强度 `low`, `high`, `max`）、多轮对话和图像理解：
  - 思考强度的实现参考 https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/
  - 多伦对话的实现参考 https://api-docs.deepseek.com/zh-cn/guides/multi_round_chat/
  - 图像理解的实现参考 https://api-docs.deepseek.com/zh-cn/guides/vision/
