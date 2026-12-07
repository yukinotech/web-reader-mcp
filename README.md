# Web Reader

Web Reader 是一个托管在 ChatGPT Sites 的只读 MCP 插件，用于把公开网页，尤其是微信公众号文章，转换为 Markdown。

`read_webpage({ url })` 返回原文 URL、标题、作者、发布时间和正文。未知的作者或发布时间为 `null`。正文直接来自页面，保留图片和链接的 URL。图片继续由原站托管，显示效果取决于原站的访问策略。

## 使用

在 ChatGPT 网页版的 **Plugins → Personal → Created by you** 找到发布 Site 时创建的 **Web Reader**，按界面提示安装或连接。在同一账号和工作区开启一个普通聊天，在输入框中用 `@Web Reader` 选中插件，再发送例如：

> 调用 read_webpage 读取 https://mp.weixin.qq.com/s/3R1ylE5MpL4x6W1k7zrdHA，告诉我来自工具的标题、作者、发布时间，并概述文章最后一段。

Site 保持创建者私有。是否能在普通聊天中选择该插件取决于当前账号和工作区能力。直接添加外部 MCP 是另一种接入方式，其套餐限制见 [OpenAI 帮助中心](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)。

## 实现和验证

- Sites 的 Worker 入口为 `dist/server/index.js`，在 `POST /mcp` 提供发现、工具枚举和调用。
- 微信用标准 HTTP 请求拉取 HTML，按公众号模板直接转换 `#js_content`，包括懒加载图片。验证、迁移、下线或缺少正文的页面返回明确错误。通用网页使用 Mozilla Readability 定位正文。
- 实现复用了 LinkeDOM、Turndown 和 Readability。微信请求头与懒加载处理参考 [wx2md-worker](https://github.com/loadchange/wx2md-worker)，验证页判定参考 [readgzh](https://github.com/sweesama/readgzh)，Sites 打包和只读工具元数据参考 [qq-notification-mcp](https://github.com/denmushi/qq-notification-mcp)。
- 目前支持普通公众号图文文章和静态 HTML 正文。要求登录或互动验证、付费墙、纯视频、由 JavaScript 动态生成且原始 HTML 无正文的页面可能读取失败。图片仅保留链接。

```sh
npm ci
npm run check
npm test
npm run test:live
```

`test:live` 请求四篇真实文章，检查标题、作者、时间、正文片段和长度、图片数量及部分文章的正文链接。脚本只输出统计，不保存原文。它用与部署相同的 Worker 构建产物运行，网络出口取决于执行环境。

## 部署

通过 Sites 创建私有 Site，使用其项目 ID 更新 `.openai/hosting.json`，保留 `capabilities: ["mcp"]`。运行 `npm run build`，通过 Sites 的源仓库和部署流程发布 `dist/`。部署后使用 Sites 自动创建的插件。
