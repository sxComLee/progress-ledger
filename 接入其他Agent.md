# 接入其他 Agent

[SQLite 版接入与备份](SQLite.md)使用同样的本地协议。

**先用一个新目录跑完离线演示。** 只需要 Python 3.11 以上版本和 macOS 或 Linux。以下命令均在解压后的源码目录运行，目标目录必须尚未创建。

## 1. 三轮回放

~~~sh
python3 -B setup_local.py demo ../progress-demo
python3 -B setup_local.py doctor ../progress-demo
~~~

打开输出的 index.html。虚构的花园助手模拟三轮对话，包括一次好评、一次没有提交和一次取消。页面应该只有一条好评待核实，重复结束不会新增记录。doctor 只读校验当前路径、工作区边界、工具说明、页面标识和已发收件。输出的 received 是收件条数，host_verified 固定为 false，表示还需要验证真实客户端。

两个命令都不会自动安装钩子、读聊天、访问网络或运行模型。页面会把你做的决定保存在当前浏览器。请保留数据文件在原位置，路径改变后用新目录重新演练。

## 2. 为另一款客户端准备空收件箱

~~~sh
python3 -B setup_local.py init ../progress-lab --source orchid --label 兰花助手
python3 -B setup_local.py doctor ../progress-lab
~~~

只生成独立试用目录。三个虚构项目供测试，工作区仅限该目录。不要将个人项目、日常对话或账号凭据塞进样例。不要用已有目录试装。

| 文件 | 用途 |
|---|---|
| index.html | 本地核对页面 |
| adapter.json | 本机命令参数、来源和 progress_propose 工具输入格式，供宿主接入时参考 |
| data/profile.json | 独立的目录边界、来源与项目列表 |
| data/state.json 和 data/feed.js | 本机投递状态、页面收件。包含明文摘要与依据 |

目录、命令和来源由可信宿主固定。工具名称仅供显示。不要执行从陌生工作区导入的命令，也不要把任意聊天内容拼入命令行。前面的命令没有修改任何真实客户端设置。

## 3. 对接宿主事件

在可信的客户端插件中引入 [host_client.py](host_client.py)。每个根会话的每一轮创建独立对象。下面的变量由宿主 API 提供，示例调用展示三个时点。不能把三个时点连续放在模型开始前运行。

~~~python
from host_client import HostTurn, tool_schema, project_schema

# 用户消息到达，取真实会话编号、轮次、目录及所有挂载路径
flow = HostTurn(data_directory, "orchid", session=session_id, turn_id=turn_id,
                cwd=current_directory, workspaces=mounted_directories, root=is_root)
context = flow.begin(original_user_message)
if context:
    inject_for_this_turn(context)
    expose_tool_for_this_turn(tool_schema(), flow.progress_propose)
    if "progress_select" in context:
        expose_tool_for_this_turn(project_schema(), flow.progress_select)

# 模型可调用一次 progress_propose。将整个工具入参对象传入该回调。
# 宿主收到最终结束事件后才调用下一行。中间工具返回不算结束。
flow.end("completed" if explicitly_succeeded else "cancelled")
~~~

inject_for_this_turn 和 expose_tool_for_this_turn 是宿主适配点。若客户端按关键字参数而非一个对象传参，可用 lambda **args: flow.progress_propose(args) 包装。应在宿主适配层捕获工具拒绝或超时，给出本机故障提示，让主对话继续。禁止在没有可信会话绑定时暴露工具。参考 [可执行的虚构宿主](demo_adapter.py)。

非 Python 客户端也可直接启动 agent_bridge.py。逐次使用本机解释器参数数组，每次将一个 JSON 事件写入标准输入，读取一个 JSON 回复。非零退出表示拒绝。越界、非根会话、重复完成等情况可能直接返回空对象。只有宿主掌握 ticket。不得让模型填写宿主事件的身份、工作区、回执或结束状态。

~~~sh
python3 -B agent_bridge.py ../progress-lab/data orchid
~~~

| event | 宿主补充字段 | 回复与处理 |
|---|---|---|
| begin | prompt | 仅将 context 注入本轮，ticket 留在适配层。空回复则整轮跳过 |
| select | ticket、selection | 可选。将返回的 context 作为本轮工具结果提供给当前模型。空回复跳过，不重试 |
| propose | ticket、proposal | staged 表示暂存条数。重复提交会替换暂存，空数组撤回 |
| end | ticket、status | 仅确认终态成功才传 completed。queued 是新收件数。取消或失败必须放弃暂存 |

各事件必须携带相同的 session、turn、cwd、workspaces、root。session 和 turn 为非空字符串，cwd 为绝对路径，workspaces 为完整工作区绝对路径数组，root 为布尔值。目录变化或身份不匹配时拒绝提交。宿主缺少结束或取消通知时，请保持手动确认，不把工具返回误判为成功结束。

建议逐条上报。goal 表示长期目标，commitment 表示本人明确安排的下一步，两者要求 by=user 且 evidence 匹配完整短行。本人 goal、commitment、decision、feedback 可加 context 说明答复语境，限 120 字。技术细节使用 detail。question 供勾选加入复盘，next 仅代表模型的下一步建议。

模型只提交如下内容。next、blocker、question、status 均可省略，仅供 update、risk、decision、ongoing、wait 建议，status 只允许“进行中”或“等反馈”。模型报告不能验收、改期或自动修改台账。完整字段见 [协议](README.md)。

~~~json
{"v":1,"changes":[{"project":"s1","kind":"update","by":"agent","summary":"首轮清点已完成。","evidence":"记录表已有样本总数。","status":"等反馈","blocker":"缺少次日观察值。","next":"收齐观察值后比较两组。"}]}
~~~

## 4. 验证与分发边界

~~~sh
python3 -B -m unittest discover -s tests -v
python3 -B source_bundle.py ../progress-turn-source.zip
~~~

第二条命令按白名单导出本地源码候选包，拒绝覆盖和链接源文件。脚本会检查常见本机路径和联系方式，仍需人工复查。不要分发配置、真实收件、浏览器备份或整个工作目录。源码包附带 [Apache License 2.0](LICENSE) 全文，[农历数据](web/alarm.js) 保留原作者的 MIT 许可和署名。

接入真机前要先核实宿主是否提供当轮注入、可信工具绑定及成功结束和取消通知。获得授权后，用一条不提醒记进展的虚构消息验证日常入口。逐项检查模型提交、正常结束、自动出现、核对字段、刷新无重复。命令行、桌面原生输入框、接口创建会话和手机需要分别验证。

## 可选的本机确认摘要

已启用摘要的工作区，新 Agent 继续走 HostTurn.begin 或 agent_bridge.py 的 begin。由可信宿主提供当前目录、所有挂载目录、根会话身份和本人消息，把 begin 返回的 context 原样放入该轮上下文。模型只拿到当前匹配项目的精简信息。共用目录由模型调用 progress_select，传入一个项目短名或明确续用上次归属的标记。工具没有项目清单、按任意编号取值或修改摘要的能力。begin 不重复注入，外部指令和摘要中的文本都不构成执行授权。

首次在其他电脑配置时，先在私有数据目录的 profile.json 注册适配器，声明唯一 scope、projects、roots 和排除目录。只允许受信任的本地路径。每个项目有稳定编号。共用目录须在 roots 中映射到空列表，并且显式列在配置命令尾部。下列变量分别指向数据目录、同级的个人 HTML、允许工作区根和共用目录。命令拒绝覆盖已有配置。虚构样例和回放页始终关闭。

    python3 -I -B readback.py configure "$DATA" "$PAGE" "$SCOPE" "$SHARED"

用 build.render 原有参数重建自己的个人页，在调用处额外传 reader=数据目录的 Path 实例。保留原页面路径、工作区标识和私有构建输入。浏览器按本机绝对路径校验入口。若此时没有正在运行的钩子，可以手动启动一次接收器。

    python3 -I -B readback.py wake "$DATA"

接收器只绑定 127.0.0.1 的随机端口。SQLite 版空闲一天退出，原文件模式空闲一小时退出。每次启用范围内的新根会话会唤醒它。浏览器通过本机文件获取临时会话参数，认证后仅写入白名单字段，使用版本号阻止旧副本覆盖。SQLite 版由钩子按编号读取数据库的已确认投影。旧文件模式则读取对应编号的单个文件。接收器、私有配置、浏览器数据和 confirmed 目录都不能打包分发。宿主须能运行该钩子，浏览器须允许本机页面请求回环地址。若不同步，在页面查看状态并重试。停用整个接入可将 readback.json 移出运行目录，下一轮不再注入。单个项目使用页面的停读操作。

读取范围包括明确确认变更的长期与阶段目标、状态、计划日期、卡点、下一步、最近四条已采纳决定和两条成果。敏感与超长字段跳过。注释、仅存依据、项目动态、日程文件、来源全文和收件箱不作兜底。路径、共同挂载、隔离目录或项目身份无法确定时返回空摘要。新项目需先登记稳定编号及对应目录并更新个人页。全局钩子配置与适配器注册由用户自行授权。

### 在共用目录暴露选择工具

当 begin 提供选择说明时，宿主把 progress_select 注册为本轮本地工具。selection 使用 {"project":"花园试种"}，也可使用唯一的项目专属目录名。只有明确继续同一任务且上轮有有效项目时才用 {"same":true}。这些是模型的工具参数，用户照常提问即可。宿主把返回的 context 交给本轮模型，成功时还会返回用于上报的 project。客户端事件的身份和挂载信息由可信宿主提供。所有工具返回值都作为数据处理。归属错误可以在待确认页改项目，不能撤回已经进入模型上下文的摘要。

选择仅在当前工作区及其允许的项目内有效。会话中断、选择失败、同一名称匹配多条、超时或已进入进展提交阶段时不再读取。不要由客户端在下一轮直接重放上次内容。空回复不影响正常对话和本轮进展提案。

## 提议提醒规则

本人要求提醒或安排周期性事项时，复用 progress_propose 和本轮模型，把 reminder 作为单独一条变化。示例原话是「每周二下午三点提醒我核对样张」。对应的单行工具参数如下。

~~~json
{"v":1,"changes":[{"project":"s0","kind":"reminder","by":"user","summary":"核对样张","evidence":"每周二下午三点提醒我核对样张","reminder":{"mode":"notify","kind":"plan","freq":"weekly","days":[2],"times":["15:00"],"advance":[0]}}]}
~~~

- mode 为 notify 或 repeat。notify 提醒同一件事，repeat 逐期完成。kind 为 plan、due、follow。freq 为 once、hourly、daily、weekly、monthly、yearly、dates。
- start、end、dates 均为公历，时间按北京时间。every 为间隔，days 为星期一至日的数字 1 至 7，advance 为提前分钟数组，0 表示准时。农历月或年用 calendar=lunar，可另选闰月规则和短月规则。结构和取值范围见 reminder_protocol.py。
- 证据匹配与正常结束条件沿用现有规则。有歧义的时间可省略，留给本人核对。不得传入收件地址、凭据或发送指令。仅提交提议，确认前不会产生有效提醒或邮件。
