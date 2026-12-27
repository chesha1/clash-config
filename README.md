# Mihomo 桌面配置

直接导入 [config.yaml](config.yaml)。主配置参考 [MyClash 精简版](https://github.com/AIsouler/MyClash/blob/main/Config/mihomoConfigLite.yaml)，由本仓库维护。所有外部域名和 IP 规则均来自 [MetaCubeX/meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat/tree/meta/geo)，由 Mihomo 每 24 小时更新。

## 在 Clash Party 中使用

1. 新建配置并导入 `config.yaml`。个人例外已写进 `rules`，请解除旧 `index.js` 覆写，避免引用已删除的策略组。
2. 关联本地节点覆写。如果已有可用的节点覆写，直接复用即可。订阅地址、节点和入口解析留在客户端。
3. 如果节点依赖自定义入口解析，保留私有的 `hosts` 和 `dns.proxy-server-nameserver`。Clash Party 的本地配置可能使用共享 DNS 和 TUN 设置。覆写中的 `dns!` 会替换整个 DNS 段。如果要使用主配置的 DNS 分流，请以主配置的 `dns` 段为基础，在客户端合入节点专用解析设置。
4. 切换前确认「自动选择」中有节点。AI 默认选日本，「加密货币」默认选台湾，其他服务默认跟随「默认代理」。地区组为空时拒绝连接，可在服务组中改选可用地区。TUN 按需在客户端开启。

本地文件型节点覆写示例。路径相对于 Mihomo 的工作目录，节点文件的顶层字段为 `proxies`。

```yaml
proxy-providers:
  local:
    type: file
    path: ./proxy_providers/nodes.yaml
    health-check:
      enable: true
      url: https://www.gstatic.com/generate_204
      interval: 300
```

首次启动时，内核可从工作目录中的 `BundleMRS.7z` 提取规则。缺少的规则和日常更新通过「默认代理」下载。若规则集为空，先检查节点能否访问 `raw.githubusercontent.com`。

## 分流顺序

- Ondo 和 Polymarket 固定走香港，Ethena、`img.bgstatic.com` 和 `img.bitgetimg.com` 固定走台湾。其余命中 [MetaCubeX 加密货币规则集](https://github.com/MetaCubeX/meta-rules-dat/blob/meta/geo/geosite/category-cryptocurrency.list) 的请求走「加密货币」，可单独切换出口。该规则集优先于广告过滤，两个集合重叠的域名不会被拦截。
- 国服和游戏下载直连。Steam 连接管理与内容缓存也直连，商店和社区走「国际游戏」。实际下载地区仍由 Steam 决定。
- Gryphline 和 HoYoverse 先匹配「国际游戏」，避免被 `cn` 集合提前直连。
- 微软、谷歌、苹果和开发工具的中国区规则优先。GitHub Copilot 走 AI，GitHub 和容器镜像走「开发工具」。
- YouTube、Telegram 和 Google 共用「默认代理」。Gemini 仍走 AI，`learning.google.com` 仍走美国。
- 仅拒绝 YouTube 的 UDP/443，促使客户端回退到 TCP。广告误拦截时把「广告过滤」切到 `PASS`，继续匹配后续规则。
- 未命中的流量交给「默认代理」。IP 规则带 `no-resolve`，不会为了比对地址额外解析域名。

## 验证

安装开发依赖后，`pnpm lint` 和 `pnpm test` 可离线检查脚本、YAML、策略引用和分流优先级。

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm test
pnpm test:routes
```

`pnpm test:routes` 需要联网和本机 Mihomo 内核，可用 `MIHOMO_BIN` 指定可执行文件。它先执行 `mihomo -t`，再下载当前规则，在临时目录启动只监听回环地址的测试内核。所有测试出口均拒绝连接，只核对 TCP 请求命中的策略，不访问样本站点或使用真实节点。
