# CloudDeck 个人版 Linux 部署指南

适用于使用 systemd 的 64 位 Debian / Ubuntu 云主机。准备一个可以 SSH 登录、可以使用 sudo 的账户。程序已内嵌网页和 SQLite 驱动，服务器不需要安装 Go、Node.js、Python、Docker 或独立数据库。

**只上传对应架构的部署压缩包和校验文件。** 不要上传整个项目、`.tools`、`data/demo`、本地密钥或 Windows 可执行文件。正式服务不带 `-demo`，没有默认管理员密码。

## 1. 选包并上传

在电脑的项目根目录打开 PowerShell。把前三行换成实际 SSH 用户、主机地址和端口。地址不要带协议。若使用单独的 SSH 私钥，在 ssh 和 scp 命令中均加上 `-i "私钥路径"`。

```powershell
$Login = "ubuntu"
$Server = "203.0.113.10"
$Port = 22
$Remote = "$Login@$Server"
ssh -p $Port $Remote "uname -m"
```

首次 SSH 连接请通过云控制台核对主机指纹。按查询结果选择部署包。

| uname -m | PowerShell 变量 | 文件 |
|---|---|---|
| x86_64 | `$Arch = "amd64"` | `bin/clouddeck-linux-amd64.tar.gz` |
| aarch64 或 arm64 | `$Arch = "arm64"` | `bin/clouddeck-linux-arm64.tar.gz` |

以下以常见的 x86_64 主机为例。ARM 主机请把第一行改为 `$Arch = "arm64"`。

```powershell
$Arch = "amd64"
$Package = "clouddeck-linux-$Arch.tar.gz"
Get-FileHash -Algorithm SHA256 ".\bin\$Package"
scp -P $Port ".\bin\$Package" ".\bin\$Package.sha256" "${Remote}:"
ssh -p $Port $Remote
```

如果已用文件管理器把两个文件上传到用户主目录，可以直接执行下一节。压缩包内有一个 Linux 程序、一个 systemd 服务文件和本文档。

## 2. 在服务器校验、解压

以下命令在服务器的 Bash 中执行。每一节都请确认上一步成功后再继续。校验失败时停止安装并重新上传。

```bash
cd "$HOME"
case "$(uname -m)" in
  x86_64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) echo "未提供此 CPU 架构的安装包"; exit 1 ;;
esac
PKG="clouddeck-linux-$ARCH.tar.gz"
sha256sum -c "$PKG.sha256" &&
  RELEASE="$(mktemp -d "$HOME/clouddeck-release.XXXXXXXX")" &&
  tar -xzf "$PKG" -C "$RELEASE" &&
  cd "$RELEASE" &&
  ls -l "bin/clouddeck-linux-$ARCH" deploy/clouddeck.service
```

应出现 `OK`，并列出程序和服务文件。请在同一 SSH 会话里继续，下面的命令会使用当前目录和 `$ARCH`。若是升级已有实例，跳至第 7 节。

## 3. 首次安装并设置开机启动

服务使用独立系统账户 `clouddeck`。若系统已有同名用户，请先确认是为此服务建立的专用账号，且存在同名用户组。请勿复用其他应用或个人的账户。

```bash
id clouddeck >/dev/null 2>&1 || sudo useradd --system --user-group --home-dir /var/lib/clouddeck --no-create-home --shell /usr/sbin/nologin clouddeck
sudo install -o root -g root -m 0755 "bin/clouddeck-linux-$ARCH" /usr/local/bin/clouddeck
sudo install -o root -g root -m 0644 deploy/clouddeck.service /etc/systemd/system/clouddeck.service
sudo systemctl daemon-reload
sudo systemctl enable --now clouddeck
sudo systemctl status clouddeck --no-pager
```

服务应显示 `active (running)`。systemd 创建并管理工作目录 `/var/lib/clouddeck`，程序通过相对路径写入其中的 `data/personal`。服务配置可参阅 [systemd 执行环境说明](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)。

```bash
sudo ss -lntp | grep ':8787'
curl -fsS http://127.0.0.1:8787/api/login
```

监听地址应为 `127.0.0.1:8787`。新库首次访问预期返回 `"Demo":false`、`"Setup":true`、`"Logged":false`。已经完成初始化的库会返回 `"Setup":false`。若结果异常，先看第 8 节。

## 4. 从电脑连接并创建管理员

当前版本只监听服务器回环地址，并校验请求的 Host 和 Origin。**不要在安全组或防火墙放行 8787，不要直接用公网 IP 或域名访问面板。** 保留现有 SSH 入口，建议只允许可信来源连接。使用 [OpenSSH 本地端口转发](https://man.openbsd.org/ssh.1) 访问，SSE 监控和 Web SSH 共用这条隧道。

完成上一步后可在远端输入 `exit` 回到原来的 PowerShell 窗口，使用第 1 节的变量。若换了窗口，请先重新设置 `$Remote`、`$Port`。

```powershell
ssh -N -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -p $Port -L 127.0.0.1:18787:127.0.0.1:8787 $Remote
```

该命令保持运行且通常没有输出。打开电脑浏览器访问 **[http://127.0.0.1:18787/](http://127.0.0.1:18787/)**。本地使用 18787 是为了避开电脑上的演示服务。关闭 SSH 窗口或按 Ctrl+C 会关闭隧道，服务器上的程序继续运行。以后访问时重开隧道即可。

1. 首次启动后立即创建唯一管理员，使用独立强密码，长度为 10–72 字节。初始化接口在创建管理员前对可连接到该主机回环端口的进程开放，优先选择本人独占的主机。
2. 进入「系统设置 → 登录与安全」启用 TOTP，安全保存认证器密钥。浏览器显示「演示模式」时请先检查是否打开错了端口。
3. 添加云账户和服务器。SSH 主机指纹要与目标主机可信控制台里的指纹比对。远端 Linux 采集使用 shell、awk、df、cut 和 /proc。管理机需能出站连接目标 SSH 端口，目标安全组需允许管理机的实际出口地址。
4. 确认面板显示实时同步，约每 4 秒更新。账户余额默认手动录入，可按资源费率估算。需要微信提醒时在「汇率与通知」选择 PushPlus，填写 Token，按需测试，再保存。

> 直接配置公网反向代理可能导致 API 返回 403、登录失败或终端无法连接。当前版本未实现可信代理与对外域名配置。请勿关闭来源校验或强制伪造 Origin。若本地已有另一个个人实例，建议用独立浏览器配置文件访问，避免同名 Cookie 相互覆盖。

## 5. 常用运维命令

在服务器执行。

```bash
sudo systemctl is-active clouddeck
sudo systemctl is-enabled clouddeck
sudo journalctl -u clouddeck -n 80 --no-pager
sudo journalctl -u clouddeck -f
```

按 Ctrl+C 可退出日志跟踪。以下命令按需单独执行。

| 操作 | 命令 |
|---|---|
| 重启 | `sudo systemctl restart clouddeck` |
| 停止 | `sudo systemctl stop clouddeck` |
| 启动 | `sudo systemctl start clouddeck` |
| 停止并取消自启动 | `sudo systemctl disable --now clouddeck` |
| 查看配置 | `sudo systemctl cat clouddeck` |

## 6. 数据、备份和恢复

| 文件 | 用途 |
|---|---|
| `/usr/local/bin/clouddeck` | 单文件程序 |
| `/etc/systemd/system/clouddeck.service` | 自启动配置 |
| `/var/lib/clouddeck/data/personal/deck.db` | SQLite 数据库，含管理员、会话、资产和通知配置 |
| `/var/lib/clouddeck/data/personal/master.key` | 默认自动生成的主密钥，丢失后无法解密原凭据 |

普通迁移可使用系统设置中的加密 JSON 导入导出。仅包含云账户、服务器及 SSH 凭据，不含管理员、TOTP、脚本、日志、通知配置或完整记账历史。请单独保管导出密码。

**完整备份**会短暂停机并断开网页终端，请在没有执行任务或传输文件时进行。在服务器的 SSH 会话里执行以下命令，不要在 CloudDeck 自己的网页终端里停止它。

```bash
BACKUP="/var/backups/clouddeck/$(date +%Y%m%d-%H%M%S).tar.gz"
sudo install -d -o root -g root -m 0700 /var/backups/clouddeck
sudo systemctl stop clouddeck
sudo tar -C /var/lib/clouddeck -czf "$BACKUP" data/personal
sudo systemctl start clouddeck
sudo tar -tzf "$BACKUP"
echo "$BACKUP"
```

确认压缩包包含数据库和密钥，并将备份加密后离机保存。tar.gz 本身不加密。若自行配置了 `CLOUDDECK_KEY`，须另外备份该环境变量的原值，恢复时继续注入同一个值。当前模板默认使用自动生成的密钥文件。

**完整恢复**时先安装对应版本的服务，替换示例中的备份文件名。确认文件来自可信来源，解压前先查看清单。以下步骤把当前库改名留存，不会把旧数据库文件混进新库。

```bash
BACKUP="/var/backups/clouddeck/20261226-220000.tar.gz"
sudo tar -tzf "$BACKUP"
```

确认清单正确后执行。

```bash
sudo systemctl stop clouddeck &&
  sudo mv /var/lib/clouddeck/data/personal "/var/lib/clouddeck/data/personal.before-restore-$(date +%s)" &&
  sudo tar -C /var/lib/clouddeck -xzf "$BACKUP" &&
  sudo chown -R clouddeck:clouddeck /var/lib/clouddeck/data/personal &&
  sudo systemctl start clouddeck
sudo systemctl status clouddeck --no-pager
```

恢复后用备份时的管理员凭据登录，在系统设置中退出其他设备。确认新库可用后再处理旧库。不要用空白密钥文件替换原密钥。

## 7. 升级和回滚

先按第 6 节做完整备份，再按第 1、2 节上传并解压新包。保留原来的工作目录、服务配置和密钥。在新包解压目录中执行。

```bash
sudo install -m 0755 /usr/local/bin/clouddeck /usr/local/bin/clouddeck.previous &&
  sudo install -m 0755 "bin/clouddeck-linux-$ARCH" /usr/local/bin/clouddeck.next &&
  sudo mv -f /usr/local/bin/clouddeck.next /usr/local/bin/clouddeck &&
  sudo systemctl restart clouddeck
sudo systemctl status clouddeck --no-pager
curl -fsS http://127.0.0.1:8787/api/login
```

若新版本启动失败，需要回滚程序，可执行下列命令。若涉及数据库格式升级，还需按第 6 节恢复升级前的备份。

```bash
sudo install -m 0755 /usr/local/bin/clouddeck.previous /usr/local/bin/clouddeck.rollback &&
  sudo mv -f /usr/local/bin/clouddeck.rollback /usr/local/bin/clouddeck &&
  sudo systemctl restart clouddeck
```

## 8. 常见问题

| 现象 | 处理方式 |
|---|---|
| Exec format error | 检查 `uname -m` 并重新选包，不要上传 .exe |
| 服务提示端口占用 | 用 `sudo ss -lntp` 检查。修改服务文件的 `-port` 后重载 systemd 并重启，同时修改隧道最后的端口 |
| 本地 18787 已被占用 | 把隧道命令中第一个端口改成 18788，并用浏览器访问 18788 |
| SSH 隧道提示 administratively prohibited | 检查 SSH 服务是否允许本地转发，必要时仅为管理用户允许转发至 127.0.0.1:8787 |
| API 返回 403 | 使用隧道和完整的 127.0.0.1 本地地址，避免代理改写 Host 或 Origin |
| 重启后再次显示初始化 | 暂停创建管理员，检查 WorkingDirectory 和 data/personal 路径，确认使用的是原库 |
| master.key missing 或密钥校验失败 | 恢复匹配的密钥文件或原环境变量，切勿重建覆盖 |
| SSH 异常或采集异常 | 检查管理机到目标机的网络、主机指纹、用户凭据、命令权限和 Linux 采集工具 |
| TOTP 校验失败 | 检查手机和服务器的系统时间，使用 `timedatectl status` 检查时钟同步 |

