---
"cx-viewer": patch
---

修复 shell_command 提交后 Git 变更面板刷新延迟或漏刷的问题。支持带 -C、-c 等全局参数的 Git 命令，并在包装脚本隐藏命令时通过提交摘要识别已完成的提交。
