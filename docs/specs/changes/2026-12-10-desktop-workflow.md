# `waata desktop` 项目工作流程

## 使用说明
以用户的视角出发，展示用户如何使用 `waata desktop` 自动化测试一个应用：
1. 用户新创建一个测试站点，比如：
    ```json
    {
        test_site_id: "9f2c1a7b3d4e5f60", // 系统uuid生成，这里仅仅是示例，便于理解
        test_site_name："4gaBoards",
        test_site_url："http://localhost:3000",
        // TODO: 等相关字段，我暂时只想到这三个关键的
    }
    ```
2. 用户在正确的站点下创建测试会话，比如：
    ```json
    {
        test_session_id: "fdd806d5413f7faa",
        test_session_site: "9f2c1a7b3d4e5f60",
        test_session_goal: "Create the project '4GB-B01 Release Lab' as a project administrator. Administrator's username is 'admin', password is '6fb14b49e7192fe1efe9d1d6a587c491877328f269211396571568fd029826d2caa63a911082445c1f2f774c675cc77c72cf7b4c7067d7eac8bac459c0cda137'",
        test_session_expectation: "After returning to the dashboard and refreshing, the project appears exactly once in both the dashboard and the sidebar, and both entries open the same project.", // optional，在用户选择『验证』模式后才有这个内容，如果是『探索』模式，就不需要这个字段的内容了。
        // TODO 等相关字段，我暂时只想到以上这些  
    }
    ```
3. 用户新建好测试站点，新建好测试会话，确定是『验证』模式还是『探索』模式，填写好测试会话中的测试内容，确定好模型、思考强度，点击发送，将测试信息传给 test agent egine 后观察测试结果。

## 设计说明

- 『验证』模式 和 『探索』模式在前端通过一个类似 switch 的结构；
- 目前系统支持多模型，所以一个下拉框供用户选择模型，一个下拉框支持用户选择对应模型的不同思考强度；
