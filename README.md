# DSH HTTP 访问复制修复

通过局域网 IP 等 `http://` 地址访问 DSH 时，页面不是「安全上下文」，浏览器不提供异步剪贴板 API，`navigator.clipboard` 为 `undefined`。右侧「文件」面板右键菜单里的「复制文件路径」「复制文件夹路径」以及链接右键菜单里的「复制链接地址」直接调用 `navigator.clipboard.writeText`，因此抛出 `TypeError`，界面提示「无法复制，请检查内容是否可用后重试」。聊天区的「复制」按钮和「复制会话 ID」不受影响，因为它们使用的 `writeClipboard` 工具函数在 API 缺失时会回退到 `document.execCommand('copy')`。

本插件不修改 DSH 自带的插件，只在页面加载时补上同样的回退：

- 仅当 `navigator.clipboard.writeText` 不可用时，为 `navigator.clipboard` 提供一个 `writeText`：通过隐藏的 `textarea` 和 `document.execCommand('copy')` 写入系统剪贴板，随后把焦点还给原来的元素。无论复制成功还是失败，都会尝试恢复输入框光标、选区及方向，或正文和可编辑区域的原选区。若原元素被移除或浏览器不支持相关选区接口，恢复可能不完整，但不会改变复制结果。
- 浏览器拒绝写入时，按原生 API 的方式抛出 `NotAllowedError`，界面显示 DSH 原有的失败提示。
- 通过 HTTPS 或 `localhost` 访问时 `navigator.clipboard` 本就可用，插件不做任何改动。

生效后，DSH 中由点击或按键直接触发、调用 `navigator.clipboard.writeText` 的文本复制（例如上面三个菜单项）都会走这个回退。

## 安装

在 DSH 的 **插件 → 添加插件** 中选择本仓库根目录，安装后刷新页面。针对 DSH 0.2.2-rc.5 开发；插件只使用浏览器标准 API，不依赖 DSH 的内部模块。

## 验证

安装并刷新页面后：

1. 右键一个文件，选择「复制文件路径」；右键一个文件夹，选择「复制文件夹路径」；右键一个链接，选择「复制链接地址」。三次都应提示「已复制」，把内容粘贴到别处核对。
2. 如果平时用键盘操作右键菜单，用回车再触发一次。
3. 聊天区的「复制」、「复制会话 ID」仍然正常，往输入框粘贴仍然正常。

也可以在浏览器控制台执行 `typeof navigator.clipboard?.writeText`：通过 HTTP 地址访问且插件生效时，结果为 `"function"`。

## 限制

- 回退方式要求复制由点击或按键触发。先做异步处理再写入剪贴板的复制（例如 PDF 预览的整页复制）不在触发操作之内，仍可能被浏览器拒绝。
- 只补 `writeText`。「复制图片」依赖的 `write` 和 `ClipboardItem` 在 HTTP 下同样不可用，仍会提示「无法复制」。
- 插件不提供读取剪贴板的 `readText`。
- `document.execCommand` 已被标记为废弃，但主流浏览器仍然支持；某个浏览器移除它之后，这些操作会退回到原有的失败提示。
- 停用插件并刷新页面后恢复原状：通过 HTTP 访问时，上述菜单项又会提示「无法复制」。根本的解决方式是通过 HTTPS 或 `localhost` 访问 DSH。

## 开发

`npm run check` 检查语法并运行测试。测试使用模拟的 DOM 对象，只覆盖插件的逻辑，不能代替在真实浏览器中的验证。
