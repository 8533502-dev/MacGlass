# 向 MacGlass 灵动岛发送一条本地 AI Agent 完成提醒（兼容 TO-DO-Panel 接口）
$body = @{
  title   = "代码构建与测试已完成"
  project = "mac-glass-shell"
} | ConvertTo-Json -Compress

Invoke-RestMethod -Uri "http://127.0.0.1:43821/notify/antigravity" -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
