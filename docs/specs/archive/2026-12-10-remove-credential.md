# 清理系统的凭据和隐私设计

- 当前项目具有非必要的凭据和隐私加密：
  - 用户名和密码的输入通过 `credential` 管理；
  - Playwright 截取 screenshots 时对敏感信息进行脱敏；
