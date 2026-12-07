# 更新记录

## 0.1.0 · 2026-12-07

- 通过 HTTP 地址访问 DSH 且浏览器未提供 `navigator.clipboard.writeText` 时，为复制文本的操作提供基于隐藏 `textarea` 与 `document.execCommand('copy')` 的回退，用于解决文件面板「复制文件路径」「复制文件夹路径」和「复制链接地址」提示「无法复制」的问题。
- 浏览器已有可用的剪贴板 API（HTTPS、`localhost`）时不做任何改动。
