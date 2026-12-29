# 本地 SQLite

在 macOS 或 Linux 上使用 Python 3.11 或更高版本。先在一个新目录创建由三个虚构项目组成的独立数据库。这个命令只写入指定的新目录，启动仅限本机的服务，不安装 Agent 钩子或登录项。

~~~sh
python3 -I -B ledger_cli.py init ../my-ledger
python3 -I -B ledger_cli.py check ../my-ledger/data
python3 -I -B ledger_cli.py backup ../my-ledger/data ../my-backup.sqlite3
~~~

用浏览器打开命令返回的 index.html。服务退出、重启电脑或长时间未访问后，运行以下命令并刷新。接入项目钩子后，合适的对话也能唤起服务。

~~~sh
python3 -I -B ledger_cli.py wake ../my-ledger/data
~~~

**迁入旧版数据**。在旧的个人版里进入「数据与导出」，选择完整备份。把导出的文件存放在仓库外，保留原件。下面的命令只接受完整个人备份，使用全新的目录。导入后先核对项目、已确认条目和待确认收件，再单独接入 Agent。原有登录项、邮箱、摘要授权和项目到目录的映射不会随 JSON 转移。旧版纯离线示例依旧使用独立浏览器存储。

~~~sh
python3 -I -B ledger_cli.py init ../restored --from-backup ../full.json
~~~

### 数据边界

- SQLite 中的 items 保存事项、历史、复盘、提醒规则，decisions 保存核对结果，inbox 按原始 ID 保留每条依据。经允许回读的字段在 confirmed 中，暂停读取时立即停止提供该项目摘要。网页保存时主记录和对应的摘要在同一事务提交。
- 数据库版本与收件序号分开。另一个窗口先保存时，旧窗口不能覆盖新版本。核对期间新到的收件不会被旧页面的保存删除。数据库连接中断时，页面会提示重连；桥接的本机传输日志可在恢复后重放。state.json 存放活动轮次和可重放的收件，feed.js 兼容旧版本。不要编辑这些文件或把它们提交到 Git。
- 项目范围、适配器配置和模板是独立文件。邮件凭据与投递程序仍独立管理。应用只连接本机回环地址，使用临时凭据和请求签名校验。除非自行启用邮件或其他外部适配器，不需要远端服务。请将整个本机目录及导出的备份视为私有文件，SQLite 文件本身没有额外加密。
- 日常备份通过 SQLite 在线备份接口生成独立文件。整目录恢复时先在隔离目录核对数据库和同一工作区的 ledger.json、profile.json、readback.json、页面与配置，保留原目录和较新的收件日志。页面位置改变后需重新构建。不要直接用旧库覆盖正在运行的库。

### 适配同步服务

sync_port.LocalSync 是可测试的本机接口，没有网络连接或后台同步。pull(after,limit) 按稳定序号返回摘要变更元数据，current(pid) 只取目前允许共享的字段，撤回后返回空。stage(source,event_id,base,fields) 将外来数据放入隔离区，通过来源和事件 ID 去重，版本不匹配时返回冲突。暂存数据不能确认事项、改变提醒或提供给 Agent。未来的调用方需要另行实现身份、权限、传输、冲突核对和删除策略。
