# 进展簿 · Progress Ledger

**把散落在多个 Agent 对话里的进展，按项目放进同一个「待确认」列表。** 你只看哪里变了、依据是什么，再决定是否更新项目。

比如你上午用 Codex 改完样张，下午在 Antigravity 里讨论作者反馈。晚上打开进展簿，两轮对话提出的更新会归到「创刊号」下。你可以对照原话，决定是继续等作者核对，还是安排下一步。

[先看演示](#安装与试用) · [使用 SQLite](#使用-sqlite) · [接入 Codex 或 Antigravity](#接入-codex-或-antigravity) · [接入自己的 Agent](#接入自己的-agent) · [排查问题](#排查问题) · [Apache 2.0](LICENSE)

![进展簿虚构示例。左侧按项目列出待确认的进展，右侧对照“明天进行”与拟修改的日期，保留原状态和负责人。](docs/review.png)

*虚构数据回放。右侧的「明天进行」只会提议改日期。*

- **由当前对话的模型判断。** 无需另配模型或 API 密钥。只处理接入后的新轮次，不扫描旧聊天。模型可能漏报或选错项目。
- **先核对，再入账。** 打开项目名查看来源和拟修改的字段。可改归属、只存依据、忽略，或确认后撤销。模型报告不能代替你验收。
- **数据放在本机。** 日常版使用 SQLite。同一台电脑的不同浏览器可共用账本。下一轮对话可以按项目读取已确认的摘要，未确认提议不会进入摘要。

## 安装与试用

需要 macOS 或 Linux、Python 3.11 及以上版本和现代浏览器。核心功能只用 Python 标准库，无需安装依赖、部署服务器或登录账号。原生 Windows 暂不支持。

~~~sh
git clone https://github.com/sxComLee/progress-ledger.git
cd progress-ledger
python3 --version
python3 -B build.py
~~~

没有 Git 也可以[下载 ZIP](https://github.com/sxComLee/progress-ledger/archive/refs/heads/main.zip)，解压后在含 `build.py` 的目录执行最后两行。若 `python3` 指向旧版本或 macOS 的开发工具占位程序，请改用已安装的解释器，例如 `python3.12`。下文命令都在源码根目录运行。

**双击 `example/index.html`，进入「待确认」。** 首次打开有 3 条虚构收件，其中 2 组需要核对，另 1 组在「其他动态」里。试着点项目名，对照原话和建议。

| 项目 | 本人原话 | 可以核对什么 |
| --- | --- | --- |
| 香草种植 | 明天进行 | 只改检查日期，原时间、状态和负责人不变 |
| 种子交换 | 符合预期 | 先看认可的是哪项交付，再决定是否标为完成 |
| 创刊号 | 她说很好 | 记下好评，独立核对是否完成仍然未知 |

演示使用预设的模型判断，选择保存在当前浏览器。它不会安装钩子、调用模型或向你的日常账本写入数据。

## 使用 SQLite

下面的命令会在源码目录旁新建私有目录 **`my-ledger`**，请确保它还不存在。第一次运行会放入 3 个示例事项，收件箱为空。已有完整备份的用户可直接按 [SQLite 恢复说明](SQLite.md) 导入新目录。

~~~sh
python3 -I -B ledger_cli.py init ../my-ledger
python3 -I -B ledger_cli.py check ../my-ledger/data
~~~

`init` 会启动仅监听本机的服务，并打印 `index.html` 的绝对路径。打开 **`../my-ledger/index.html`**，确认显示「本机 · SQLite」。首次检查应看到 `"items":3`、`"inbox":0`、`"missing":0` 和 `"integrity":"ok"`。建库和接入 Agent 是两个独立步骤。

1. **建一个事项。** 点「新建 → 所属项目 → ＋ 新建项目或领域」，填入事项名称、领域、项目和阶段目标。已有项目可直接选。没接 Agent 时，也能在「今天」手动记进展。
2. **处理有变化的项目。** 在「待确认」对照原文。同一事项的多条消息可以合并，取消勾选的来源留到下次。分项核对时可以补充、修改或移除提取结果，原文保留。长期目标和验收需要单独检查。
3. **回看和复用。** 在「最近记录」查看决定和依据，把还没想清楚的问题放进「待复盘」。确认过的经验可以在同领域的新事项中复用。

重新开机或服务休眠后，运行下面的命令，再刷新原页面。已有账本无需再次 `init`。

~~~sh
python3 -I -B ledger_cli.py wake ../my-ledger/data
~~~

## 接入 Codex 或 Antigravity

先试一个**独立的虚构工作区**，看你的客户端能否在一轮对话后送来进展。这个步骤生成项目级钩子，不修改用户级配置，也不连接上面的 SQLite 账本。

~~~sh
python3 -B build.py --trial ../agent-trial
~~~

1. 用编辑器查看下表对应的文件，核对里面的 Python、脚本和数据目录。用客户端打开 **`agent-trial` 文件夹**，只挂载这个目录。按客户端提示审查并信任钩子。已有同类全局钩子时，先避免重复接入。
2. 新开对话，发送一句虚构反馈，例如「创刊号的作者说样张很好，还没自己核完。」等待正常结束。模型是否提交由当前客户端和这轮对话决定。
3. 打开 **`../agent-trial/index.html`**，查看「待确认」和「其他动态」。如果收到这条反馈，核对项目、原话和来源，再刷新检查有没有重复。反馈本身不应把事项标为完成。

| 客户端 | 试用目录里的配置 | 什么时候送达 |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/hooks/) | `.codex/hooks.json` | `UserPromptSubmit` 提供本轮说明，模型暂存提议，`Stop` 投递，`Interrupt` 放弃 |
| [Antigravity](https://antigravity.google/docs/hooks/?tab=cli) | `.agents/hooks.json` | `PreInvocation` 提供说明，`PostToolUse` 校验指定的 `run_command` 输出，根会话正常结束且空闲后投递 |

两款工具的交互式 CLI 可用 `/hooks` 查看加载情况。客户端版本、工作区信任和本机工具权限都会影响结果。桌面端需要在实际使用的客户端里单独试。钩子会增加少量上下文，模型调用本地工具时可能消耗原客户端额度。

试通后，按下方 [连接日常账本](#连接日常账本) 的步骤重新生成配置。试用配置含绝对路径，直接复制会继续指向试用收件箱。

## 接入自己的 Agent

只要客户端能在每轮开始时提供上下文、向模型开放本地工具，并区分正常结束与取消，就可以复用当前对话的模型。先用一个虚构客户端跑通传递过程。

~~~sh
python3 -B setup_local.py demo ../agent-demo
python3 -B setup_local.py doctor ../agent-demo
~~~

打开 `../agent-demo/index.html`。三轮回放分别是好评、没有提议、取消。预期只有一条好评，检查结果包含 `"received":1` 和 `"active":0`。`"host_verified":false` 表示这里只验证了本地传递，仍需在自己的客户端里测试。

<details>
<summary>用 Python 跑一次完整的提交和收件</summary>

下面创建一个新的空收件箱，注册来源 `orchid`，生成 `adapter.json` 和示例页。代码模拟一轮对话，提议内容预先写好，便于先排除模型行为的影响。

~~~sh
python3 -B setup_local.py init ../agent-lab --source orchid --label 兰花助手
python3 -B - <<'PY'
from pathlib import Path
from host_client import HostTurn

root = Path("../agent-lab").resolve()
flow = HostTurn(root / "data", "orchid", session="demo", turn_id="first",
                cwd=root, workspaces=[root], root=True)
message = "作者说样张很好，还没自己核完。"
context = flow.begin(message)
if context:
    row = dict(project="s0", kind="feedback", by="user",
               evidence=message, summary="样张收到好评，独立核对尚未完成。")
    print(flow.progress_propose({"v": 1, "changes": [row]}))
    print(flow.end("completed"))
PY
python3 -B setup_local.py doctor ../agent-lab
~~~

首次应依次看到 `staged` 为 1、`queued` 为 1 和 `received` 为 1。打开 `../agent-lab/index.html`，点「创刊号」核对原话。重复结束同一轮不会再多一条。

</details>

### 将调用接到真实客户端

每轮根对话新建一个 [HostTurn](host_client.py)。由客户端提供真实会话、轮次、当前目录、所有挂载目录和结束状态。把上面写死的示例换成以下三个时点的回调。

| 时点 | 客户端要做的事 |
| --- | --- |
| 收到用户消息 | 调用 `flow.begin(message)`。返回空就跳过。否则把返回的说明放进当前轮，并用 `tool_schema()` 注册 `progress_propose`。共用目录出现选项目提示时，再用 `project_schema()` 注册 `progress_select` |
| 模型调用工具 | 将选项目的参数交给 `flow.progress_select(selection)`，把结果交回模型。模型判断有进展时才调用 `flow.progress_propose(proposal)`。此时仅暂存 |
| 对话结束 | 正常结束才调用 `flow.end("completed")`。取消用 `"cancelled"`，出错用 `"failed"`。一次工具调用返回时，对话可能仍在继续 |

非 Python 客户端可以按 `adapter.json` 中的命令参数启动 [agent_bridge.py](agent_bridge.py)，每个事件通过标准输入传一份 JSON，读取一份 JSON 回复。由宿主保管轮次凭据，勿将用户消息拼入命令行。接入代码、事件字段和提醒示例见 [接入其他 Agent](接入其他Agent.md) 与 [可执行示例](demo_adapter.py)。

## 连接日常账本

以上试用目录各自独立。要让几个工具共用一份 SQLite 账本，**所有接入都要指向同一个 `data` 目录**。下面用刚创建的 `../my-ledger` 和示例项目「创刊号」演示，数据留在工作目录外。

<details>
<summary>为一个项目建立独立工作目录，并生成配置</summary>

先备份，等当前对话结束后再操作。示例只适合自己控制的本机目录。默认给 Codex 创建一个新的 `work-codex` 目录。接入其他工具时，把 `client` 改成 `"antigravity"` 或 `"orchid"`。每次只配一个工具，若目标目录已存在就停止。

~~~sh
python3 -B - <<'PY'
from pathlib import Path
import json
import turn

client = "codex"
project = "s0"
data = Path("../my-ledger/data").resolve(strict=True)
profile = data / "profile.json"
cfg = json.loads(profile.read_text(encoding="utf-8"))
folders = {"codex": ".codex", "antigravity": ".agents"}
work = data.parent / ("work-" + client)
if client not in (*folders, "orchid") or project not in cfg["projects"]:
    raise SystemExit("请检查客户端名称和项目编号")
if str(work) in cfg["roots"] or (client == "orchid" and client in cfg.get("adapters", {})):
    raise SystemExit("已有配置，请先检查")
work.mkdir(mode=0o700)
if client in folders:
    target = work / folders[client]
    target.mkdir(mode=0o700)
    turn.atomic(target / "hooks.json", turn.encode(turn.templates(data)[client]))
else:
    cfg.setdefault("adapters", {})["orchid"] = "兰花助手"
cfg["roots"][str(work)] = [project]
turn.atomic(profile, turn.encode(cfg))
print(cfg["projects"][project], work)
PY
~~~

- **Codex / Antigravity** 先查看新目录中的钩子，再用客户端只打开打印出的工作目录。要预览两份配置，可执行 `python3 -I -B turn.py templates ../my-ledger/data`。已有钩子请逐项合并，保留原配置。
- **自己的 Agent** 把 `HostTurn` 的前两个参数设为 `Path("../my-ledger/data").resolve()` 和 `"orchid"`，实际插件请固定为该数据目录的绝对路径。用 `work-orchid` 作为工作目录。客户端仍需实现上面的回调。
- **接收结果** 在 `../my-ledger/index.html` 查看「待确认」，再执行 `python3 -I -B ledger_cli.py check ../my-ledger/data`。收到新记录时 `inbox` 增加，`missing` 应为 0。`inbox` 统计全部收件，包含已处理的记录。

</details>

**换成自己的项目时**，在私有的 `data/profile.json` 中查看 `projects`，把示例中的 `s0` 换成对应编号。`roots` 将绝对目录映射到项目编号，子目录优先使用最具体的映射。仅使用 `scope` 允许的目录。不要为了接入而把整台电脑或个人主目录加入允许范围。

网页新建的项目不会自动注册到 Agent 项目表。若要注册，可导出个人版「完整备份」，按 [恢复步骤](SQLite.md) 在新目录初始化。核对新旧项目和收件，保留原目录备份。接入时把示例中的 `../my-ledger/data` 换成新路径，停用旧钩子，避免两个账本同时收件。

**下一轮对话**在专属目录会自动匹配项目。已配置的共用目录由模型根据当轮意图选择一个项目，归属不明时跳过读取。你可以在「数据与导出 → Agent 读取」预览或暂停某个项目的摘要。摘要只取已确认且允许共享的字段，包含目标、状态、计划日期、卡点、下一步和最近的决定、成果。只存依据、未确认提议和复盘草稿不进入摘要。

## 排查问题

| 现象 | 先检查 |
| --- | --- |
| 初始化提示目录已存在 | 旧账本用 `wake`。试用或恢复时选一个新目录，保留原目录 |
| 页面提示连接失败，找不到 `.command` 文件 | 源码版直接执行上面的 `wake` 命令，按打印的路径打开原页面。浏览器需允许本地页面访问 `127.0.0.1` |
| 对话结束却没有新进展 | 确认打开了对应的 `index.html`。前台约每 5 秒检查一次。展开「待确认」底部的「收件检查」，查看「未提交」「提交被拒」「已取消」等计数 |
| 一直显示「等待首个轮次信号」 | 检查钩子是否已加载、目录是否在范围内、是否挂载了其他目录。移动过源码或更换了解释器时，要重新生成配置 |
| 有收件，Agent 下一轮却读不到 | 检查项目编号、当前目录和摘要预览。未确认、仅存依据、停读、项目不明确时都可能没有摘要 |
| 两个窗口同时修改 | 先复制未保存的输入，再刷新旧窗口核对新值。系统会拒绝用旧版本覆盖新记录 |

## 备份与隐私

在「数据与导出」下载完整 JSON 备份。要合并到当前账本，点「导入与合并」先预览差异。使用增量备份时，保留对应的完整备份和最后一份累计增量。也可以用下方命令另存 SQLite 快照，目标文件名须未被占用。

~~~sh
python3 -I -B ledger_cli.py backup ../my-ledger/data ../my-backup.sqlite3
~~~

- SQLite 文件没有额外加密。私有目录还包含页面、配置、收件日志 `state.json` 和兼容文件 `feed.js`。请把它们和备份留在公开仓库之外。数据库快照不含外部附件、凭据或全部配置。[备份与恢复细节](SQLite.md)
- 进展簿不保存完整聊天。收到的摘要和依据会保留在本机。Antigravity 的钩子只接受符合本轮格式的输出，其他命令输出不由进展簿保存。原客户端如何记录对话和工具输出取决于它自己的设置。
- 项目名、工具说明和允许读取的已确认摘要可能随客户端请求发给原模型。请先检查共享字段，只在可信环境接入。关闭读取无法撤回已经发给模型的内容。云端同步目前只预留了[本地接口](sync_port.py)。

<details>
<summary>协议与开发检查</summary>

`progress_propose` 接受一份 JSON 对象。下面这条提议要求用户本轮原话中有完整的一行「她说很好」。

~~~json
{"v":1,"changes":[{"project":"s0","kind":"feedback","by":"user","summary":"样张收到好评，独立核对情况未知。","evidence":"她说很好"}]}
~~~

- 每轮最多 10 条，重复暂存会替换本轮内容，空数组可撤回。正常结束才投递，重复结束不会新增收件。`project` 填候选编号、明确的项目短名或空字符串。`summary` 最多 120 字，`evidence` 最多 200 字。
- `by` 取 `user` 或 `agent`。本人原话按本轮前 100 行中的完整非空短行校验。`goal`、`commitment`、`accept`、`schedule` 只接受本人依据。只有 `schedule` 另填 `date`，格式为 `YYYY-MM-DD`。
- `update`、`risk`、`decision`、`ongoing`、`wait` 可附 `next`、`blocker`、`question` 和 `status`，状态限「进行中」或「等反馈」。本人目标、承诺、决定和反馈可加 `context`。技术依据用 `detail`，提醒提议用 `reminder`。字段见 [工具定义](host_client.py) 和 [校验逻辑](turn.py)。
- 运行 `python3 -B -m unittest discover -s tests -v` 检查本地行为。回放和单元测试无法证明某个模型在日常对话中会主动提交。报告问题时请使用虚构数据，说明系统、Python 和客户端版本、复现步骤、预期及实际结果。

</details>

<details>
<summary>可选的提醒与邮件</summary>

在事项中设置一次或周期提醒，也可以核对 Agent 提议的提醒。可重复提醒同一件事，或让每期独立完成。按北京时间计算，支持公历和农历。页内提醒需要页面保持打开。

邮件发送需单独配置，默认关闭。个人版使用 Node.js 20 及以上版本。单次运行可执行 `python3 -I -B mail_worker.py ../my-ledger/data`。macOS 登录自启另需 `cryptography` 和 `keyring` 的 macOS 后端。试用前请审查 [邮件程序](mail_worker.py) 和 [登录项管理](mail_login.py)。

要启用时，运行 `python3 -I -B mail_login.py install ../my-ledger/data` 创建当前用户的登录项。将 `install` 换成 `setup` 配置邮箱并验证登录，凭据存入 macOS 钥匙串。随后在「提醒与邮件」里核对收件地址和通知内容。`status` 查看状态，`uninstall` 停用登录项。邮件会包含事项标题和日期，启用前请检查收件人。

</details>

## 许可证

进展簿采用 [Apache License 2.0](LICENSE)（`Apache-2.0`）。

[农历数据](web/alarm.js) 由 lunar-javascript 1.8.2 离线生成，仍遵循 MIT 许可证。文件中保留了原作者 6tail 的版权声明和许可全文。
