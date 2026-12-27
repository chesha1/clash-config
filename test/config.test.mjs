import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';

const source = await readFile(new URL('../config.yaml', import.meta.url), 'utf8');
const config = parse(source, { merge: true });
const { rules, dns, 'rule-providers': providers, 'proxy-groups': groups } = config;
const byName = new Map(groups.map(group => [group.name, group]));

test('主配置可以先导入，节点和私密设置留在客户端', () => {
  assert.deepEqual(config.proxies, []);
  assert.deepEqual(config['proxy-providers'], {});
  assert.equal(config['allow-lan'], false);
  assert.equal(config.tun.enable, false);
  assert.equal(config.secret, undefined);
  assert.equal(config['external-controller'], undefined);
  assert.equal(config.mode, 'rule');
  assert.equal(dns['enhanced-mode'], 'fake-ip');
  assert.ok(dns['proxy-server-nameserver'].every(url => url.endsWith('#DIRECT')));
  assert.ok(dns.nameserver.every(url => url.endsWith('#默认代理')));
});

test('规则、DNS 和下载代理引用有效，策略组无循环或重名', () => {
  const checked = new Set(['DIRECT', 'REJECT', 'PASS']);
  function checkTarget(name, path = []) {
    if (checked.has(name)) return;
    assert.ok(byName.has(name), `未定义的策略组 ${name}`);
    assert.ok(!path.includes(name), [...path, name].join(' → '));
    const group = byName.get(name);
    assert.ok(group.proxies?.length || group['include-all'], name);
    for (const child of group.proxies ?? []) checkTarget(child, [...path, name]);
    checked.add(name);
  }

  assert.equal(byName.size, groups.length);
  for (const rule of rules) checkTarget(rule.replace(/,no-resolve$/, '').split(',').at(-1));
  for (const provider of Object.values(providers)) checkTarget(provider.proxy);
  for (const server of dns.nameserver) checkTarget(server.split('#')[1]);
  for (const name of byName.keys()) assert.ok(checked.has(name), `未使用的策略组 ${name}`);
});

test('所有规则集均来自 MetaCubeX，格式、包内路径和引用一致', () => {
  const used = new Set();
  for (const rule of rules) {
    for (const [, name] of rule.matchAll(/RULE-SET,([^,)]+)/g)) {
      used.add(name);
      assert.equal(rule.endsWith(',no-resolve'), providers[name]?.behavior === 'ipcidr', rule);
    }
  }
  for (const key of [...Object.keys(dns['nameserver-policy']), ...dns['fake-ip-filter']]) {
    if (!key.startsWith('rule-set:')) continue;
    const name = key.slice('rule-set:'.length);
    assert.equal(providers[name]?.behavior, 'domain', key);
    used.add(name);
  }
  assert.deepEqual(used, new Set(Object.keys(providers)));
  for (const [name, provider] of Object.entries(providers)) {
    const ip = name.endsWith('-ip');
    const path = `geo/${ip ? 'geoip' : 'geosite'}/${name.replace(/-ip$/, '')}.mrs`;
    assert.equal(provider.type, 'http');
    assert.equal(provider.format, 'mrs');
    assert.equal(provider.behavior, ip ? 'ipcidr' : 'domain');
    assert.equal(provider.interval, 86400);
    assert.equal(provider.url, `https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/${path}`);
    assert.equal(provider['path-in-bundle'], path);
  }
});

test('测速组按地区筛选订阅，空组不回退到直连', () => {
  const samples = { 香港: 'HK 01', 日本: '东京', 台湾: '台灣', 新加坡: 'SG-3', 美国: 'US01' };
  for (const group of groups.filter(g => g['include-all'])) {
    assert.equal(group['empty-fallback'], 'REJECT');
    assert.ok(group['exclude-type'].split('|').includes('direct'));
  }
  for (const [name, example] of Object.entries(samples)) {
    const group = byName.get(name);
    assert.equal(group.type, 'url-test');
    assert.equal(group['include-all'], true);
    const pattern = new RegExp(group.filter.replace(/^\(\?i\)/, ''), 'i');
    assert.match(example, pattern);
    assert.doesNotMatch('Australia Business', pattern);
  }
});

function before(first, second) {
  assert.ok(rules.includes(first) && rules.indexOf(first) < rules.indexOf(second), `${first} 应在 ${second} 前`);
}

test('加密货币默认选台湾，保留指定地区的个人例外', () => {
  const group = byName.get('加密货币');
  assert.equal(group.type, 'select');
  assert.equal(group['default-selected'], '台湾');
  assert.ok(group.proxies.includes('台湾') && group.proxies.includes('默认代理'));
  const crypto = 'RULE-SET,category-cryptocurrency,加密货币';
  for (const rule of [
    'DOMAIN-SUFFIX,ondo.finance,香港', 'DOMAIN-SUFFIX,polymarket.com,香港',
    'DOMAIN-SUFFIX,ethena.fi,台湾', 'DOMAIN,img.bgstatic.com,台湾', 'DOMAIN,img.bitgetimg.com,台湾',
  ]) before(rule, crypto);
  before('RULE-SET,private-ip,DIRECT,no-resolve', crypto);
  before(crypto, 'RULE-SET,category-ads,广告过滤');
  before(crypto, 'RULE-SET,category-dev,开发工具');
  before(crypto, 'RULE-SET,geolocation-cn,DIRECT');
  before(crypto, 'RULE-SET,geolocation-!cn,默认代理');
});

test('国内子集和专用规则优先，通用域名、IP 和兜底规则在后', () => {
  assert.equal(new Set(rules).size, rules.length);
  assert.deepEqual(rules.filter(rule => rule.startsWith('MATCH,')), ['MATCH,默认代理']);
  assert.equal(rules.at(-1), 'MATCH,默认代理');
  for (const category of ['category-games-cn', 'category-games@cn', 'category-game-platforms-download']) {
    before(`RULE-SET,${category},DIRECT`, 'RULE-SET,category-games-!cn,国际游戏');
  }
  for (const category of ['category-games-!cn', 'hypergryph@!cn']) {
    before(`RULE-SET,${category},国际游戏`, 'RULE-SET,cn,DIRECT');
  }
  before('RULE-SET,microsoft@cn,DIRECT', 'RULE-SET,microsoft,Microsoft');
  before('RULE-SET,category-ai-!cn,AI', 'RULE-SET,category-dev,开发工具');
  before('RULE-SET,category-dev,开发工具', 'RULE-SET,microsoft,Microsoft');
  before('RULE-SET,google@cn,DIRECT', 'RULE-SET,google,默认代理');
  before('RULE-SET,youtube,默认代理', 'RULE-SET,google,默认代理');
  before('RULE-SET,geolocation-!cn,默认代理', 'RULE-SET,cn,DIRECT');
  before('RULE-SET,cn,DIRECT', 'RULE-SET,cn-ip,DIRECT,no-resolve');
});

test('YouTube、Telegram 和 Google 共用默认代理，不设独立代理组', () => {
  for (const name of ['YouTube', 'Telegram', 'Google']) {
    assert.ok(!byName.has(name), name);
    before(`RULE-SET,${name.toLowerCase()},默认代理`, 'RULE-SET,geolocation-cn,DIRECT');
  }
  for (const name of ['telegram-ip', 'google-ip']) {
    before(`RULE-SET,${name},默认代理,no-resolve`, 'RULE-SET,cn-ip,DIRECT,no-resolve');
  }
});

test('Steam 只补充内容缓存和连接管理，国服与 TokenHub 交给规则集', () => {
  for (const suffix of ['steamserver.net', 'cm.steampowered.com', 'steamcontent.com']) {
    before(`DOMAIN-SUFFIX,${suffix},DIRECT`, 'RULE-SET,category-games-!cn,国际游戏');
  }
  for (const suffix of ['steampowered.com', 'steamcommunity.com', 'steamstatic.com', 'akamaized.net']) {
    assert.ok(!rules.includes(`DOMAIN-SUFFIX,${suffix},DIRECT`));
  }
  assert.ok(!rules.some(rule => /hypergryph\.com|tokenhub\.tencentmaas\.com/.test(rule)));
});

test('只对 YouTube 的 UDP/443 做协议回退', () => {
  const reject = 'AND,((NETWORK,UDP),(DST-PORT,443),(RULE-SET,youtube)),REJECT';
  assert.deepEqual(rules.filter(rule => rule.includes('DST-PORT,443')), [reject]);
  before(reject, 'RULE-SET,youtube,默认代理');
});
