// lib/products.js — the SMALL curated set (v2.0).
//
// v1 carried 57 hand-written recipes as the primary source of commands; the
// 2026-12-08 probe against the real aliyun CLI 3.6.0 showed 9 of 43 checked
// verbs did not exist (ecs release-instance, rds describe-db-instance, cms
// describe-*, cdn describe-*) and 3 product codes were wrong (oss is a
// deprecated standalone tool, kvstore -> r-kvstore, dns -> alidns).
//
// v2.0 therefore moves the source of truth to the CLI's own catalog
// (lib/catalog.js). This file keeps only:
//   - FEATURED: a handful of products worth probing for aliyun_discover,
//     with REAL API names (verified against the CLI catalog)
//   - inferProduct(): map a user's words (code or Chinese name) to a code
//   - FEATURED_RECIPES: a few high-frequency entry points per featured
//     product, as shortcuts only — the full list lives in the CLI
//
// API names below are PascalCase exactly as the CLI reports them.

export const FEATURED = [
  { code: 'ecs', name: '云服务器 ECS', probe: ['ecs', 'DescribeInstances'], countPath: ['TotalCount'] },
  { code: 'vpc', name: '专有网络 VPC', probe: ['vpc', 'DescribeVpcs'], countPath: ['TotalCount'] },
  { code: 'rds', name: '云数据库 RDS', probe: ['rds', 'DescribeDBInstances'], countPath: ['TotalCount'] },
  { code: 'r-kvstore', name: '云数据库 Tair / Redis', probe: ['r-kvstore', 'DescribeInstances'], countPath: ['TotalCount'] },
  { code: 'sls', name: '日志服务 SLS', probe: ['sls', 'GetProject'], countPath: ['TotalCount'] },
  { code: 'ossadmin', name: '对象存储服务管理 OSS', probe: ['ossadmin', 'ListBuckets'], countPath: ['TotalCount'] },
  { code: 'cms', name: '云监控 CMS', probe: ['cms', 'DescribeMetricRuleList'], countPath: ['TotalCount'] },
  { code: 'ram', name: '访问控制 RAM', probe: ['ram', 'ListUsers'], countPath: ['TotalCount'] },
  { code: 'cdn', name: '内容分发 CDN', probe: ['cdn', 'DescribeCdnService'], countPath: ['TotalCount'] },
  { code: 'alidns', name: '云解析 DNS', probe: ['alidns', 'DescribeDomains'], countPath: ['TotalCount'] },
  { code: 'polardb', name: '云原生数据库 PolarDB', probe: ['polardb', 'DescribeDBClusters'], countPath: ['TotalCount'] },
];

// Code aliases users are likely to type. Verified against the CLI catalog:
//   redis/tair/kvstore -> r-kvstore, dns/domain -> alidns,
//   mysql -> rds, polardb/mysql-pg -> polardb, k8s -> cs, nacos -> mse.
export const CODE_ALIASES = {
  redis: 'r-kvstore',
  tair: 'r-kvstore',
  kvstore: 'r-kvstore',
  'redis-oss': 'r-kvstore',
  dns: 'alidns',
  domain: 'alidns',
  mysql: 'rds',
  postgres: 'rds',
  pg: 'rds',
  polardb: 'polardb',
  'polardb-pg': 'polardb',
  'mysql-pg': 'polardb',
  k8s: 'cs',
  kubernetes: 'cs',
  nacos: 'mse',
  config: 'mse',
  slb: 'slb',
  elb: 'slb',
  ess: 'ecs',
  sec: 'ecs',
  instance: 'ecs',
  bucket: 'oss',
};

// Chinese / English name -> code. Checked against the CLI's own product
// table where possible; kept as a fast path BEFORE the catalog lookup.
export const NAME_ALIASES = {
  云服务器: 'ecs',
  ecs: 'ecs',
  云盘: 'ecs',
  快照: 'ecs',
  安全组: 'ecs',
  专有网络: 'vpc',
  vpc: 'vpc',
  交换机: 'vpc',
  云数据库: 'rds',
  rds: 'rds',
  数据库: 'rds',
  redis: 'r-kvstore',
  tair: 'r-kvstore',
  数据库缓存: 'r-kvstore',
  日志: 'sls',
  sls: 'sls',
  日志服务: 'sls',
  监控: 'cms',
  cms: 'cms',
  云监控: 'cms',
  访问控制: 'ram',
  ram: 'ram',
  用户: 'ram',
  权限: 'ram',
  内容分发: 'cdn',
  cdn: 'cdn',
  域名: 'alidns',
  alidns: 'alidns',
  解析: 'alidns',
  polar: 'polardb',
  polardb: 'polardb',
  缓存: 'r-kvstore',
  缓存数据库: 'r-kvstore',
  对象存储: 'ossadmin',
  存储: 'ossadmin',
  桶: 'ossadmin',
  负载均衡: 'slb',
  容器: 'cs',
  容器服务: 'cs',
  集群: 'cs',
  消息队列: 'mq',
  队列: 'mq',
  函数计算: 'fc',
  函数: 'fc',
  数据传输: 'dts',
  数据同步: 'dts',
  迁移: 'dts',
  审计: 'actiontrail',
  证书: 'cas',
  短信: 'dysmsapi',
  邮件: 'dm',
};

export function normalizeCode(v) {
  return String(v ?? '').trim().toLowerCase().replace(/^aliyun\s+/, '');
}

/**
 * Resolve user input to a product code.
 * @param {string} input  code, alias, Chinese name
 * @param {Array} catalogProducts  optional live catalog [{code,name}]
 * @returns {string|null}
 */
export function inferProduct(input, catalogProducts = null) {
  const raw = normalizeCode(input);
  if (!raw) return null;

  if (catalogProducts) {
    const hit = catalogProducts.find((p) => normalizeCode(p.code) === raw);
    if (hit) return hit.code;
  }
  if (CODE_ALIASES[raw]) return CODE_ALIASES[raw];
  if (NAME_ALIASES[raw]) return NAME_ALIASES[raw];

  // substring match against the live catalog (Chinese product names)
  if (catalogProducts && raw.length >= 2) {
    const hit = catalogProducts.find((p) => String(p.name ?? '').includes(raw) || String(p.code ?? '').includes(raw));
    if (hit) return hit.code;
  }
  return null;
}

export function featuredProduct(code) {
  const c = normalizeCode(code);
  return FEATURED.find((p) => p.code === c) ?? null;
}

/** Depth of a nested JSON path like ['TotalCount']. */
function pluck(obj, path) {
  let cur = obj;
  for (const key of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = cur[key];
  }
  return cur;
}

/** Best-effort sample count from a probe response body. */
export function sampleCount(product, stdout) {
  const p = featuredProduct(product);
  if (!p?.countPath) return null;
  try {
    const v = pluck(JSON.parse(stdout), p.countPath);
    return typeof v === 'number' ? v : null;
  } catch {
    return null;
  }
}

// Shortcuts only — the full catalog is reachable via aliyun_search.
// risk: 'read' | 'write' | 'guarded' (guarded entries still need confirm:true).
export const FEATURED_RECIPES = {
  ecs: [
    { group: 'daily', risk: 'read', title: '列出实例', product: 'ecs', verb: 'DescribeInstances', args: [] },
    { group: 'daily', risk: 'read', title: '列出云盘', product: 'ecs', verb: 'DescribeDisks', args: [] },
    { group: 'daily', risk: 'read', title: '列出安全组', product: 'ecs', verb: 'DescribeSecurityGroups', args: [] },
    { group: 'daily', risk: 'read', title: '列出快照', product: 'ecs', verb: 'DescribeSnapshots', args: [] },
    { group: 'daily', risk: 'read', title: '列出公网 IP', product: 'ecs', verb: 'DescribeEipAddresses', args: [] },
    { group: 'maintain', risk: 'write', title: '创建快照', product: 'ecs', verb: 'CreateSnapshot', args: ['--DiskId', '<d-xxx>', '--SnapshotName', '<name>'] },
    { group: 'maintain', risk: 'write', title: '重启实例（影响业务）', product: 'ecs', verb: 'RebootInstance', args: ['--InstanceId', '<i-xxx>'] },
    { group: 'danger', risk: 'guarded', title: '删除实例（不可恢复）', product: 'ecs', verb: 'DeleteInstance', args: ['--InstanceId', '<i-xxx>', '--Force', 'true'] },
    { group: 'danger', risk: 'guarded', title: '删除快照', product: 'ecs', verb: 'DeleteSnapshot', args: ['--SnapshotId', '<s-xxx>'] },
  ],
  vpc: [
    { group: 'daily', risk: 'read', title: '列出 VPC', product: 'vpc', verb: 'DescribeVpcs', args: [] },
    { group: 'daily', risk: 'read', title: '列出交换机', product: 'vpc', verb: 'DescribeVSwitches', args: [] },
    { group: 'daily', risk: 'read', title: '列出路由表', product: 'vpc', verb: 'DescribeRouteTables', args: [] },
    { group: 'maintain', risk: 'write', title: '创建交换机', product: 'vpc', verb: 'CreateVSwitch', args: ['--VpcId', '<vpc-xxx>', '--CidrBlock', '<cidr>'] },
    { group: 'danger', risk: 'guarded', title: '删除交换机', product: 'vpc', verb: 'DeleteVSwitch', args: ['--VSwitchId', '<vsw-xxx>'] },
  ],
  rds: [
    { group: 'daily', risk: 'read', title: '列出数据库实例', product: 'rds', verb: 'DescribeDBInstances', args: [] },
    { group: 'daily', risk: 'read', title: '查询实例详情', product: 'rds', verb: 'DescribeDBInstanceAttribute', args: ['--DBInstanceId', '<rm-xxx>'] },
    { group: 'daily', risk: 'read', title: '列出备份', product: 'rds', verb: 'DescribeBackups', args: ['--DBInstanceId', '<rm-xxx>'] },
    { group: 'maintain', risk: 'write', title: '创建备份', product: 'rds', verb: 'CreateBackup', args: ['--DBInstanceId', '<rm-xxx>'] },
    { group: 'danger', risk: 'guarded', title: '删除备份集', product: 'rds', verb: 'DeleteBackup', args: ['--DBInstanceId', '<rm-xxx>', '--BackupId', '<b-xxx>'] },
  ],
  'r-kvstore': [
    { group: 'daily', risk: 'read', title: '列出 Redis 实例', product: 'r-kvstore', verb: 'DescribeInstances', args: [] },
    { group: 'daily', risk: 'read', title: '查询实例详情', product: 'r-kvstore', verb: 'DescribeInstanceAttribute', args: ['--InstanceId', '<r-xxx>'] },
    { group: 'danger', risk: 'guarded', title: '释放实例', product: 'r-kvstore', verb: 'DeleteInstance', args: ['--InstanceId', '<r-xxx>'] },
  ],
  sls: [
    { group: 'daily', risk: 'read', title: '查询 Project', product: 'sls', verb: 'GetProject', args: ['--project', '<project>'] },
    { group: 'daily', risk: 'read', title: '查询 Logstore', product: 'sls', verb: 'GetLogStore', args: ['--project', '<project>', '--logstore', '<logstore>'] },
    { group: 'maintain', risk: 'write', title: '创建 Logstore', product: 'sls', verb: 'CreateLogStore', args: ['--project', '<project>', '--body', '{"logstore":"<name>","ttl":30,"shard":2,"index":{}}'] },
    { group: 'danger', risk: 'guarded', title: '删除 Logstore（数据不可恢复）', product: 'sls', verb: 'DeleteLogStore', args: ['--project', '<project>', '--logstore', '<logstore>'] },
  ],
  cms: [
    { group: 'daily', risk: 'read', title: '列出指标告警规则', product: 'cms', verb: 'DescribeMetricRuleList', args: [] },
    { group: 'daily', risk: 'read', title: '列出告警历史', product: 'cms', verb: 'DescribeAlertHistoryList', args: [] },
    { group: 'daily', risk: 'read', title: '列出监控主机', product: 'cms', verb: 'DescribeMonitoringAgentHosts', args: [] },
    { group: 'danger', risk: 'guarded', title: '删除告警规则', product: 'cms', verb: 'DeleteMetricRules', args: ['--Id', '<rule-id>'] },
  ],
  ram: [
    { group: 'daily', risk: 'read', title: '列出 RAM 用户', product: 'ram', verb: 'ListUsers', args: [] },
    { group: 'daily', risk: 'read', title: '列出用户策略', product: 'ram', verb: 'ListPoliciesForUser', args: ['--UserName', '<user>'] },
    { group: 'daily', risk: 'read', title: '列出角色', product: 'ram', verb: 'ListRoles', args: [] },
    { group: 'maintain', risk: 'write', title: '为用户授权', product: 'ram', verb: 'AttachPolicyToUser', args: ['--UserName', '<user>', '--PolicyName', '<policy>', '--PolicyType', 'Custom'] },
    { group: 'danger', risk: 'guarded', title: '删除 RAM 用户', product: 'ram', verb: 'DeleteUser', args: ['--UserName', '<user>'] },
  ],
  cdn: [
    { group: 'daily', risk: 'read', title: '查询 CDN 服务状态', product: 'cdn', verb: 'DescribeCdnService', args: [] },
    { group: 'daily', risk: 'read', title: '列出加速域名', product: 'cdn', verb: 'DescribeUserDomains', args: [] },
    { group: 'daily', risk: 'read', title: '列出 HTTPS 域名', product: 'cdn', verb: 'DescribeCdnHttpsDomainList', args: [] },
    { group: 'daily', risk: 'read', title: '查询域名详情', product: 'cdn', verb: 'DescribeCdnDomainDetail', args: ['--DomainName', '<domain>'] },
    { group: 'daily', risk: 'read', title: '查询域名流量', product: 'cdn', verb: 'DescribeDomainTrafficData', args: ['--DomainName', '<domain>', '--StartTime', '<ts>', '--EndTime', '<ts>'] },
    { group: 'danger', risk: 'guarded', title: '删除加速域名', product: 'cdn', verb: 'DeleteCdnDomain', args: ['--DomainName', '<domain>'] },
  ],
  alidns: [
    { group: 'daily', risk: 'read', title: '列出域名', product: 'alidns', verb: 'DescribeDomains', args: [] },
    { group: 'daily', risk: 'read', title: '查询解析记录', product: 'alidns', verb: 'DescribeDomainRecords', args: ['--DomainName', '<domain>'] },
    { group: 'maintain', risk: 'write', title: '添加解析记录', product: 'alidns', verb: 'AddDomainRecord', args: ['--DomainName', '<domain>', '--RR', '<rr>', '--Type', 'A', '--Value', '<ip>'] },
    { group: 'danger', risk: 'guarded', title: '删除解析记录', product: 'alidns', verb: 'DeleteDomainRecord', args: ['--RecordId', '<id>'] },
  ],
  polardb: [
    { group: 'daily', risk: 'read', title: '列出 PolarDB 集群', product: 'polardb', verb: 'DescribeDBClusters', args: [] },
    { group: 'daily', risk: 'read', title: '查询集群详情', product: 'polardb', verb: 'DescribeDBClusterAttribute', args: ['--DBClusterId', '<pc-xxx>'] },
    { group: 'danger', risk: 'guarded', title: '删除集群', product: 'polardb', verb: 'DeleteDBCluster', args: ['--DBClusterId', '<pc-xxx>'] },
  ],
};

const GROUP_LABELS = {
  daily: '日常巡检（只读）',
  maintain: '常见维护（写操作）',
  danger: '高危操作（须确认）',
};

/**
 * Featured shortcut bundles per product. This is a CURATED SUBSET — the
 * complete list of every API is available through aliyun_search.
 */
export function recipeGroups(productId) {
  const list = FEATURED_RECIPES[productId];
  if (!list) return null;
  const groups = {};
  for (const [key, label] of Object.entries(GROUP_LABELS)) {
    const items = list.filter((r) => r.group === key).map(({ group: _g, ...rest }) => rest);
    if (items.length) groups[key] = { label, items };
  }
  return { product: productId, groups, subset: true };
}
