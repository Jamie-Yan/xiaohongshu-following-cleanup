# 小红书关注整理 · Xiaohongshu Following Cleanup Skill

**v3.5.0 · 只读 AI Skill**　让 AI 按最近可见笔记的时间整理你的小红书关注列表。报告会说明查过多少人、哪些人应保留、哪些人可能长期停更、哪些人还缺证据。候选仅供人工复核。没有关注或取关功能。

A read-only Agent Skill for Xiaohongshu / RedNote. Review a local export or collect one with the bundled Tampermonkey script. See [SKILL.md](SKILL.md) for the English agent workflow.

## 安装 AI Skill

1. [下载 Skill 源码 ZIP](https://github.com/Jamie-Yan/xiaohongshu-following-cleanup/archive/refs/heads/main.zip) 并解压，将含有 [SKILL.md](SKILL.md) 的目录命名为 `xiaohongshu-following-cleanup`。从 GitHub 下载的目录名可能带有 `-main`。保留完整目录结构。
2. 以 Codex 为例，将该目录放在 `~/.codex/skills/` 下。如果设置了 `CODEX_HOME`，则放在其 `skills/` 下。确认文件路径以 `skills/xiaohongshu-following-cleanup/SKILL.md` 结尾，重新启动客户端。其他支持 SKILL.md 的客户端请使用各自的技能目录。
3. 已有脚本导出的 JSON 时，可直接在本机用 Node.js 分析。首次采集需另装下方浏览器脚本。Skill 不会获得浏览器权限。若 AI 无法操作已登录的浏览器，可以自己点击脚本面板，再让 AI 运行本地汇总命令。避免把原始名单发到聊天中。

可以这样调用

```text
使用 $xiaohongshu-following-cleanup 整理我的小红书关注。先检查是否已有本地导出，缺少数据时带我完成只读采集。告诉我日期核验的覆盖率、分层数量和每一档的理由，不要取关。
```

例如，已采集 100 人、只核验 3 人时，候选为 0 只说明已核验的范围内没有合格候选。其余 97 人仍缺日期。采集列表不会自动访问所有作者。

## 已有导出文件

使用 Node.js 22 或 24，在项目目录执行以下命令。第一条只显示汇总。第二条另存精简 CSV，请使用仓库外尚不存在的文件名。

```sh
node scripts/review.cjs "/path/to/xhs-following.json"
node scripts/review.cjs "/path/to/xhs-following.json" "/path/to/private-review.csv"
```

工具在本机处理最多 5,000 行、10 MiB 的 JSON 数组，复用用户脚本的分类函数。汇总里的 `coverage` 分别给出有有效检查时间的人数、日期证据合格人数、缺少可靠日期的人数和受保护人数。保护与日期统计可以重叠。精简 CSV 仅含行号、带前缀 ID、可核验笔记的 UTC 时间、日期分档、建议和原因。离线复核以文件所载信息为准，无法认证来源、重新获取站点数据或读取浏览器中后来新增的保护项。请仅处理可信的本人导出。没有日期时只能报告未知。

## 浏览器安装与升级

1. 使用桌面 Chrome 和 [Tampermonkey](https://www.tampermonkey.net/)。按浏览器提示允许用户脚本运行。查看[完整源码](xhs-following-cleanup.user.js)，打开[原始用户脚本](https://raw.githubusercontent.com/Jamie-Yan/xiaohongshu-following-cleanup/main/xhs-following-cleanup.user.js)安装，或复制全文到 Tampermonkey 新脚本并保存。无需向任何人提交登录信息。
2. 从 v3.4.2 升级时先备份 JSON，然后编辑原来的「小红书关注清理 · 只读采集测试」并替换全文。保留该名称、命名空间和 GM 存储键以便复用数据。若曾自定义昵称排除表，请自行保留。停用其他版本，尤其是能执行取关的旧脚本。
3. 正常登录 [RedNote](https://www.rednote.com/) 或 [小红书](https://www.xiaohongshu.com/)，从桌面侧栏进入本人主页，确认只有一个「关注清理 v3.5.0 · 只读分析」面板。不同域名和账号的存储分开。仅显示「去APP看更多」时请回桌面版。
4. 若面板显示「简版主页」或临时显示 0 人，先从站点首页通过「我」进入本人桌面主页，再核对已保存人数。不要因此清空记录。

## 操作

| 操作 | 用法 |
|---|---|
| ① 采集 | 先关闭关注弹窗，点①，人数留空或填官方准确总数，再打开本人主页的关注统计。不要填 1.2K 之类的约数。等到「采集完成」，刷新核对人数和时间。 |
| 管理入口 | 如普通列表不可用，可进入管理页，等非「全部」分类加载完毕，确认零勾选、操作按钮禁用，点①后仅切顶部「全部」。遇到限流或验证请停止。 |
| 本页日期抽查 | 从头像进入一位已关注作者的主页，对照页面内容检查来源与最新时间。该按钮不记录进度。 |
| ② 补日期 | 采集后 24 小时内使用，每批 1–3 人，在同一标签依次打开作者主页。暂停后再次点②会从尚未完成的人继续。请先用熟悉的活跃作者抽查。有疑问的日期保留人工核对。 |
| 设置保护 ID | 输入完整保护名单，空格分隔，使用主页末尾的 24 位小写十六进制 ID。移除保护需确认。星标和脚本里的可选昵称排除表同样优先保留。 |
| 导出 | JSON 含 ID、链接、昵称、简介和可能的笔记标题等。CSV 省略这些自由文本，保留 ID、链接、时间、来源、保护项和分档等。CSV 的 ID 带 `id_` 前缀。 |
| 导入、重置和清空 | 导入 JSON 仅供查阅，会替换当前名单，合并保护项，来源改为 import。先备份。重置②清除日期与进度。清空会删除本站当前账号的本地记录及保护项。 |

一次只运行一个标签。静置标签可能显示旧统计，刷新后再核对。重新成功采集会替换名单、进度和历史结果并保留保护 ID。① 暂停后需要从头采集。「仅网页清点」没有可用的 ID，不覆盖旧名单。名单上限 5,000，浏览器导入文件上限 5 MiB。

## 如何读报告

- `date_tier` 按核验当时的 `checked_at` 与最新可见笔记时间比较。最近六个 UTC 日历月内为 `recent`，含边界，月底按目标月末对齐。超过六个月且不超过 366 × 24 小时为 `intermediate`。严格超过 366 × 24 小时为 `over_366d`。旧报告不会随时间自动变成停更候选。
- 仅同作者、可核验、无冲突且未标为不完整的 SSR 日期参与分档。无日期、仅卡片匹配、导入查阅或证据不足为 `unknown`。首屏可能不完整，最近可见笔记不能证明作者的完整发布历史。站内 90 天分类、编辑时间和置顶顺序均不能替代笔记日期。
- `tier` 是建议。保护项优先 `keep`，已不在关注中为 `absent`。近期发文可判保留。进入 `candidate` 或 `undecided` 还需要已完成核验、明确未星标、无待复核冲突、采集及核验均未满 24 小时。其余为 `manual`。具体原因看 `tier_reason`。旧版丢失的星标值继续留空，不能从关系码还原。旧版标记不再遮蔽日期分档。旧 JSON 缺少采集时间或保护证据时，离线工具不会据此提出候选。
- `pagination` 为 `end`、`matched_total`、`matched_total_more`、`legacy` 或 `import`。遇到分页仍称有更多时，只有本人列表的精确总数、唯一 ID、网页行数、请求和顺序等核对通过才按总数保存，保留 `matched_total_more` 提示。它不影响已读到的个人日期。
- `relation_code` 为规范化的接口状态，`relation_label` 来自普通网页的 `following`、`mutual` 或管理分类 `all`。不假设 2 或 3 必然代表互关。精确核对的本人列表中，这些码不会抹去独立星标。显示名差异仍标为 `display_name`，旧记录或其他入口可能带有 `status` 或 `display_name_and_status`。不要按昵称合并账号。
- `notes_captured` 与 `notes_last_90d` 只统计捕获的笔记。历史取关字段仅兼容旧文件。本版没有执行取关的功能。新版新增字段可能不被旧脚本接受。

## 隐私与限制

脚本仅匹配两个站点的 HTTPS 桌面域名，使用用户脚本管理器的 GM 存储、标签页交接与同源 Web Locks。安装后封装页面的 fetch 和 XHR，主动采集期间读取符合路径条件的站内列表响应。② 会向站点发起真实主页访问。脚本不读取 Cookie、密码或外部脚本，不将名单发送到分析服务。平台页面本身仍会正常联网。不要公开导出、HAR、请求链接、日志截图或自定义排除名单。避免用真实导出做公开测试。

本工具与平台无隶属关系。自动滚动和访问主页可能触发限流、验证或账号限制，批次大小不保证安全。遇到登录、验证码、401、403、429、重复游标或网页结构变化时停止检查，不要自动重试。请遵守适用的平台规则。

## 验证与许可

见 [测试说明](TESTING.md) 和 [MIT 许可](LICENSE)。保留原项目版权声明。本版本沿用原有的站内响应采集、主页内嵌数据遍历和本地 GM 工作流。
