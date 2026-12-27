// 用当天的 MRS 和真实 Mihomo 跑 TCP 分流测试。所有策略均替换为拒绝出口。
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';

const cases = {
  DIRECT: [
    'beyond-cn.hypergryph.com:30000', 'beyond-cn.hypergryph.com:40000',
    'www.mihoyo.com', 'www.biligame.com', 'www.wegame.com', 'www.steamchina.com',
    'cmp1-tyo3.steamserver.net', 'cm.steampowered.com', 'cache8-tyo3.steamcontent.com',
    'cache600-new.steamcontent.com', 'steampipe.akamaized.net', 'steampipe.steamcontent.tnkjmec.com',
    'dl.steam.clngaa.com', 'dl1.steam.clngaa.com', 'dl.steam.ksyna.com', 'gstore.val.smogfly.com',
    'st.dl.eccdnx.com', 'st.dl.pinyuncloud.com', 'dl.playstation.net', 'prod.cloudflare.cdn.ea.com',
    'tokenhub.tencentmaas.com', 'cn.bing.com', 'download.visualstudio.microsoft.com',
    'www.baidu.com', 'www.apple.com', 'npmmirror.com', 'cloud.oracle.com', 'a.oraclecloud.com',
    'router.lan', '192.168.1.5', '223.5.5.5',
  ],
  国际游戏: [
    'endfield.gryphline.com', 'www.gryphline.com', 'skport.com', 'www.hoyoverse.com', 'www.hoyolab.com',
    'store.steampowered.com', 'steamcommunity.com', 'shared.steamstatic.com',
    'steamcommunity-a.akamaihd.net', 'steamstore-a.akamaihd.net',
  ],
  开发工具: [
    'github.com', 'raw.githubusercontent.com', 'mcr.microsoft.com', 'vsassetscdn.azure.cn',
    'docker.io', 'npmjs.com',
  ],
  AI: [
    'api.openai.com', 'chatgpt.com', 'gemini.google.com', 'alkalimakersuite-pa.clients6.google.com',
    'githubcopilot.com', 'api.githubcopilot.com', 'cursor.com', 'cursorapi.com', 'openrouter.ai', 'api.voct.dev',
  ],
  加密货币: [
    'api.binance.com', 'www.okx.com', 'www.coinbase.com', 'www.bitget.com', 'etherscan.io',
    'bybit-exchange.github.io', 'zftksc.launches.appsflyersdk.com',
  ],
  YouTube: ['www.youtube.com', 'r3.googlevideo.com'],
  Telegram: ['t.me', '149.154.167.99'],
  Microsoft: ['www.bing.com'],
  Google: ['www.google.com', '8.8.8.8'],
  广告过滤: ['doubleclick.net', 'ads.youtube.com', 'other.appsflyersdk.com'],
  默认代理: ['other.akamaized.net', 'www.oracle.com', 'unknown.example.net'],
  台湾: ['www.bloomberg.com', 'news.bloomberg.com', 'app.ethena.fi', 'img.bgstatic.com', 'img.bitgetimg.com'],
  香港: ['www.polymarket.com', 'clob.polymarket.com', 'ondo.finance', 'app.ondo.finance'],
  日本: ['netflixtechblog.com'],
  美国: ['imgur.com', 'learning.google.com'],
};

const mihomo = process.env.MIHOMO_BIN || 'mihomo';
const file = fileURLToPath(new URL('../config.yaml', import.meta.url));
const config = parse(await readFile(file, 'utf8'), { merge: true });
const host = '127.0.0.1';

async function downloadRules(dir) {
  const providers = {};
  let index = 0;
  for (const [name, { url, behavior, format }] of Object.entries(config['rule-providers'])) {
    assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/MetaCubeX\/meta-rules-dat\/meta\/geo\//);
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    assert.ok(response.ok, `${url} HTTP ${response.status}`);
    const path = `${index++}.mrs`;
    await writeFile(join(dir, path), new Uint8Array(await response.arrayBuffer()));
    providers[name] = { type: 'file', behavior, format, path };
  }
  return providers;
}

async function checkRoutes(dir) {
  execFileSync(mihomo, ['-d', dir, '-t', '-f', file], { stdio: 'inherit' });
  const providers = await downloadRules(dir);
  const server = createServer().listen(0, host);
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  const targets = config['proxy-groups'].map(group => group.name);
  // DIRECT 是内置出站，换一个名字才能让它也指向拒绝出口。
  const fixture = {
    'mixed-port': port,
    'allow-lan': false,
    'find-process-mode': 'off',
    'proxies': [...targets, 'test-DIRECT'].map(name => ({ name, type: 'reject' })),
    'rule-providers': providers,
    'rules': config.rules.map(rule => rule.replace(/,DIRECT(?=,|$)/, ',test-DIRECT')),
  };
  await writeFile(join(dir, 'config.yaml'), stringify(fixture));
  const core = spawn(mihomo, ['-d', dir], { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(core, 'close');
  const expected = new Map();
  let log = '';
  core.stdout.setEncoding('utf8').on('data', (chunk) => {
    log += chunk;
  });
  try {
    for (let i = 0; i < 100 && !log.includes(`listening at: ${host}:${port}`); i++) {
      if (core.exitCode !== null || log.includes('level=error')) break;
      await delay(50);
    }
    assert.ok(log.includes(`listening at: ${host}:${port}`), log);
    for (const [policy, samples] of Object.entries(cases)) {
      for (const sample of samples) {
        const target = sample.includes(':') ? sample : `${sample}:443`;
        const socket = createConnection({ port, host, signal: AbortSignal.timeout(3000) });
        socket.resume();
        socket.end(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
        await once(socket, 'close');
        expected.set(target, policy);
      }
    }
  }
  finally {
    core.kill();
    await closed;
  }

  assert.doesNotMatch(log, /level=error/);
  const lines = log.split('\n');
  for (const [target, policy] of expected) {
    const line = lines.find(entry => entry.includes(` --> ${target} `));
    const actual = line?.match(/ using ([^"]+)/)?.[1].replace(/^test-/, '');
    assert.equal(actual, policy, `${target} 应走 ${policy}，内核记录为 ${line ?? '无'}`);
  }
  console.log(`${Object.keys(providers).length} 个规则集，${expected.size} 个 TCP 分流样本通过`);
}

const workdir = await mkdtemp(join(tmpdir(), 'mihomo-routes-'));
try {
  await checkRoutes(workdir);
}
finally {
  await rm(workdir, { recursive: true, force: true });
}
