# Design Bridge Site

[English](./README.md) | 简体中文

Design Bridge 的多语言文档与 API 参考站点。

## 本地开发

需要 Node.js 24+、pnpm 10+ 和 GNU Make。以下命令均从仓库根目录执行。

### 首次检出

1. 安装依赖：

   ```bash
   pnpm install
   ```

2. 如果要保留已发布的历史版本或译文，先恢复现有 API 数据和翻译归档。
3. 生成本地预览所需的手册、API 文档、包 README 数据和搜索索引：

   ```bash
   make site-data
   ```

### 每次启动

```bash
pnpm dev:site
```

站点运行在 `http://localhost:8081`。当手册源文件或包 README 发生变化时，先运行
`make site-data` 刷新生成数据，再启动或刷新预览。应用 API 译文后，可单独运行
`make search-index` 刷新搜索索引；API 源码或注释变化时的更新方式见下方“API 文档翻译”。

## 配置流转

站点采用 `DocsSite` 独立站点集成，由它管理路由、布局、搜索和主题状态。

`docs.config.json` 声明文档来源、支持语言、页面元数据及生产数据前缀。`site.config.ts` 导出类型明确、可直接消费的 `DocsSiteOptions`，集中选择开发/生产数据 URL、解析品牌 URL、合并文案和组装 API 配置。`src/app.tsx` 为站点的 Shader 示例注册 GLSL，绑定页面声明与 React renderer，并挂载 `<DocsSite config={siteConfig} pages={pages} />`。通用代码块语言和纯文本回退由 `@galacean/docs-site` 处理。

`docs.config.json` 通过 `routePaths` 声明多语言首页、手册与 API 路径，运行时、首页链接和静态路由生成共用这些路径。
首页和品牌链接指向部署根路径，由运行时选择偏好语言。自定义页面使用 `DocsLink`，通过 `DocsSite` 管理的路由导航。

产品主题变量在 `src/styles/site-style.css` 中限定到 `.docs-root[data-layout='site']`，深色覆盖使用 `[data-theme='dark']`。
文档字体通过 `--site-doc-font-family` 定制。

`docs.config.json` 只声明 `dataBaseUrls.production`，开发使用本地数据。两个环境地址都可省略；省略生产地址时读取站点 base 下的数据，部署时需将 `data/` 包含在产物中或由宿主在对应路径提供。配置模块直接选择环境地址，缺省时使用应用 base。

CLI 检查静态路由声明，应用按声明绑定 renderer。每个页面必须有 renderer，`home` 对应 null-slug 首页。文档源语言 `sourceLocale` 为 `en`，访问兜底语言 `defaultLocale` 为 `zh-CN`，两者独立。路由 base 与数据发布前缀也各自独立，后者是 `data/` 之前的前缀。

## 站点数据

- `data/api/`：由 `make site-data` 中的 `api-docs` 步骤准备的 API manifest 与多语言 TypeDoc 快照。
- `content/manual/`：受版本管理的导航和14 种已启用语言的 Markdown 源文件。
- `data/manual/`：由 `make site-data` 生成的手册。
- `data/package-readmes/` 和 `data/search/`：由 `make site-data` 生成的 README 数据与搜索索引。

`make site-data` 依次执行 `manual-sync`、`api-docs`、`package-readmes` 和 `search-index`，
同步手册、生成 API 文档与 README 数据，最后构建搜索索引。各目标也可单独执行。
API 生成会复用完整的已配置版本，并为缺失版本生成快照。

手册总览位于 `content/manual/<locale>/index.md`，章节位于同目录的 `<slug>.md`。
首页使用 `src/pages/` 下的 React 组件，文案来自 `src/i18n/messages/`。

## 每次部署

以下命令均从仓库根目录执行。

1. 若要保留已有历史版本或译文，先恢复现有 API 数据和翻译归档。
2. 生成站点数据并构建：

   ```bash
   SITE_BASE_PATH=/design-bridge/ make build-site
   ```

3. 分别发布 `site/data/` 到 CDN、`site/dist/` 到站点托管环境。

`make build-site` 先执行 `site-data`，再通过 Vite 构建前端并生成静态路由。
`SITE_BASE_PATH` 必须以 `/` 开始和结束；需要生成 canonical 链接时，
可在构建命令前设置 `VITE_SITE_ORIGIN`，例如：

```bash
VITE_SITE_ORIGIN=https://example.com \
SITE_BASE_PATH=/design-bridge/ make build-site
```

## API 文档翻译

`make api-docs` 为 `docs.config.json` 中配置的最新版本执行 API 生成，已有完整快照会被复用。
API 源码或注释变化后，若需重建已有版本，运行：

```bash
pnpm exec galacean-docs api generate --config site/docs.config.json --force
```

API 生成不负责翻译。翻译现有快照时使用 `api-documentation-translation` skill：

1. 从 `site/data/api/manifest.json` 选择包、版本和目标语言对应的快照文件。
2. 运行以下命令提取翻译任务：

   ```bash
   pnpm exec galacean-docs api extract --config site/docs.config.json <snapshot-path>
   ```

3. 按 skill 指引翻译任务中的注释字段，保留字段 key、代码 token 和其他 JSON 数据，
   并生成对应的 translation JSON。
4. 运行以下命令应用翻译结果，再运行 `make search-index` 刷新搜索索引：

   ```bash
   pnpm exec galacean-docs api apply --config site/docs.config.json <task-path> <translation-path>
   ```

`api extract` 使用 manifest 指向的包/版本/语言 wrapper 文件，不要编辑快照或
`api/snapshots/` 中的内容寻址文件。只更新译文时不必重生成快照。
翻译任务默认写入被忽略的 `tmp/docs-tools/api-translation/`。

## 许可证

[MIT](../LICENSE) © 2019-present Ant Group Co., Ltd.
内嵌的 Remix Icon SVG 路径保留其 [Apache 2.0 许可证](./public/licenses/remix-icon.txt)。
