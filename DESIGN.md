# CloudDeck 多云服务器与试用额度管理器

## 目录
- main.go 负责 HTTP 入口、静态文件嵌入和路由。auth.go 管理登录和会话。
- gateway.go 校验可选 HTTPS 网关的来源和开关状态。公网与隧道使用独立的会话 Cookie。
- store.go 负责 SQLite、资产管理、备份与计费扩展。monitor.go 负责模型采集和 SSE。
- ssh.go 负责主机指纹、交互式终端、批量命令和 SFTP。notify.go 负责告警。
- web/src 为 React 源码，web/dist 为嵌入产物。build.ps1 和 build.sh 生成 bin 下的单文件。
- data 下按 demo 和 personal 隔离数据库及密钥。

## 静态资源

Vite 完成动态导入和资源路径解析后，web/compress.mjs 为 JS 和 CSS 生成 gzip 副本，Go embed 同时打包原始文件。HTML 每次重新验证，带内容哈希的静态文件允许长期缓存。应用字体和图标均随程序分发，加载面板无需访问外部 CDN。

## SQLite 表
单管理员模型。资产使用文本 UUID，JSON 保存可扩展配置，敏感字段单独密封。账户总额和余额以百分之一货币单位的整数保存，余额另有可选的有符号余数 RemainderMicros（百万分之一单位）。总额为 0 表示未知。日期为 YYYY-MM-DD，时间戳为 Unix 秒。
|表|字段及约束|
|---|---|
|admin|id=1，name，hash，otp 加密种子|
|sessions|token 主键（随机令牌的 SHA-256），expires|
|logs|ts，ip，ok|
|accounts|id 主键，body（名称、厂商、币种、总额、余额、起止日期、核对备注和可选估算费率）|
|ledger|account 外键级联删除，ts，balance|
|servers|id 主键，account 可空外键，body（连接信息、规格、标签、指纹、基本资费），secret 加密凭据|
|scripts|id 主键，body（名称、命令）|
|domains|id 主键，规范化域名唯一，body 含资料和并发编辑版本号|
|dns_cache|domain 外键级联删除，来源、时间、数量、错误摘要和加密的解析记录|
|cf_config|id=1，secret 加密 Cloudflare 令牌|
|ali_config|id=1，secret 加密 RAM 凭据，revision 非空时允许编辑|
|cf_write|仅开启编辑时存在，id 关联 cf_config，revision 在连接更新时更换|
|notices|id 为当前事件的 UUID，body 含资源、触发条件和已读或清除状态|
|notice_delivery|按事件 ID 保存接收端摘要和下次允许推送的时间，事件解除时级联删除|
|settings|id=1，body（加密通知配置与告警阈值）|

## 通信与信任边界

POST /api/aliyun 配置连接或断开。POST /api/aliyun/manage 按固定动作访问域名、云解析和 ESA。仅后端签发 ACS3 请求，OSS 临时上传凭据仅用于经校验的 HTTPS 存储地址。域名的 DNSProvider 为空时保留旧版 Cloudflare 或公开解析行为，aliyun 和 public 分别固定至阿里云与公开解析。切换时清除该域名的缓存。写入前比对服务商、连接版本及实时记录或生产版本。

域名和通知沿用登录、同源和会话校验。POST /api/domain 保存或删除本地资料，POST /api/cloudflare 管理令牌与编辑开关。GET /api/dns?id=… 读取缓存，POST 到同一路径触发异步更新。POST /api/notices 按事件 ID 批量设置状态。已有 SSE 流通过 revision 事件告知其他设备刷新快照，指标仍按原有协议发送。

POST /api/cloudflare/manage 接受固定操作。routes、workers、code 只读。dns.save、dns.delete、route.save、route.delete、publish 还要匹配当前编辑配置的 revision。服务端依据本地域名查找区域和所属账户，禁止指定 API 地址或跟随重定向。写操作串行，提交前核对 DNS 修改时间、路由原值或 Worker 版本，无法防止外部客户端在最后一次核对与提交之间并发写入。

Worker 代码按需读取，不持久化到 CloudDeck。服务端核对线上部署为单一版本且等于 latest，读取包括源映射的模块列表，仅替换入口内容，通过 [PATCH 最新版本](https://developers.cloudflare.com/api/workers/versions/latest/methods/edit/) 提交完整 modules 数组并要求发布。其他配置由 Cloudflare 继承。源映射文件保留，入口变动后原有的调试行号可能失效。

1. 只监听回环地址。GET /api/login 返回初始化、演示和登录状态，POST 首次建立管理员或验证 bcrypt 密码与 TOTP。每 IP 15 分钟内失败五次锁定。Cookie 为 AES-GCM 密封的不透明令牌，普通会话 12 小时，记住登录 30 天。写入要求同源及自定义请求头。
2. 其余 /api/ 路径统一校验会话。GET /api/state 提供配置快照，POST /api/save、/api/delete 编辑资源，空凭据沿用旧值。POST /api/export、/api/import 用独立口令加密备份，按 ID 合并。POST /api/security 管理安全设置。
3. GET /api/events 使用 text/event-stream，首帧为完整指标，后续每 4 秒发送变化的 ID 到指标映射。事件 id 为服务端推送时刻（Unix 毫秒）。每台主机的 At 为采样时刻，Samples 是新增的 [Unix 毫秒, CPU %, 内存 %, 延迟 ms, 上行 KiB/s, 下行 KiB/s] 数组，删除的主机发送 null。监控并发上限为 4，按主机复用 SSH 连接并独立发布。IPv4 延迟优先使用 ICMP Ping，受限时显示 TCP 握手耗时，Linux 负载取自 /proc 和 df。模拟数据仅在 demo 模式生成。
4. /api/terminal?id=... 同源 WebSocket，二进制为终端字节流，文本 JSON 为 cols、rows。POST /api/run 批量执行，/api/files、/api/upload、/api/download 为 SFTP。首次使用须核对 SHA256 主机指纹。长连接周期复核会话。
5. POST /api/billing 经鉴权后按需请求 GCP BigQuery 或 DigitalOcean，只使用请求中的临时令牌。账户 JSON 可选 Pricing.Since 和 Pricing.Rates，Balance 保存核对时原值。启用估算时按资源月费和出站流量计费，否则日均按开始至今日的实际消耗估算，DisplayCurrency 仅影响显示。exchange_rates 表保存欧洲央行最新参考汇率和日期。每台服务器的趋势使用内存环形缓冲保存最近 76 个连续在线采样，不写入 SQLite。真实 SSH 仅用于本人有权管理的机器。
