const connectorMessages: Record<string, string> = {
  "Enter a live Morlane API key": "请填写 Morlane 的 live 正式环境密钥。",
  "Invalid Morlane response": "Morlane 返回的数据不完整，本次同步未保存。",
  "Morlane merchant or environment mismatch": "Morlane 返回的商户号或环境与密钥不符。",
  "Grant only payments:read to the Morlane key": "请在 Morlane 创建只含 payments:read 权限的密钥，选择「仅读取支付」。",
  "Morlane denied access. Check key and expiry": "Morlane 拒绝了访问，请检查密钥权限和有效期。",
  "Morlane connection failed": "连接 Morlane 失败，请稍后重试。",
  "Morlane service unavailable": "Morlane 服务暂时不可用。",
  "Morlane cursor expired": "分页已失效，下次同步会重新读取这段时间的数据。",
  "Morlane pagination stalled": "Morlane 返回了重复的支付页，本次更新未保存。",
  "Morlane settings changed. Reopen settings": "Morlane 设置已变更，请重新打开连接设置。",
  "Morlane saved key unavailable. Enter it again": "已保存的 Morlane 密钥不可用，请重新填写。",
  "Invalid Morlane settings": "Morlane 配置无效，请检查后重试。",
  "Test this Morlane connection first": "请先测试 Morlane 连接并核对商户号。",
  "Morlane key storage unavailable": "无法保存 Morlane 密钥，请检查服务器的持久化存储。",
  "Morlane is not configured": "请管理员在数据源中配置 Morlane。",
  "Morlane synchronization failed": "Morlane 同步失败，请稍后重试。",
  "Morlane history is still loading": "正在同步 Morlane 历史支付，目前仅包含已读取的记录。",
  "Morlane automatic sync is off": "已关闭 Morlane 自动同步，当前数据截至上次同步。",
  "Morlane excludes unsupported assets": "部分币种未计入，仅统计 USDC、USDT 和经 Morlane 确认按 USDC 结算的 Polygon USDC.e。",
  "Renew the Morlane key": "Morlane 密钥将在 7 天内到期或已到期，请及时更新。",
  "HanfuPay history is still loading":
    "历史订单尚未同步完，当前收入仅包含已同步的部分。可继续手动同步或等待定时同步。",
  "HanfuPay automatic sync is off": "汉付 Pay 已关闭定时同步，统计仅包含上次同步的数据。",
  "HanfuPay is not configured": "请管理员在数据源中配置汉付 Pay。",
  "HanfuPay settings changed. Reopen settings": "连接设置已被修改，请刷新页面后重试。",
  "Invalid HanfuPay merchant ID": "商户号应为 1 至 18 位数字，不能以 0 开头。",
  "Invalid HanfuPay merchant private key": "商户私钥格式无效，请粘贴完整的 RSA 私钥，至少 2048 位。",
  "Invalid HanfuPay platform public key": "平台公钥格式无效，请粘贴汉付提供的 RSA 平台公钥，至少 2048 位。",
  "Enter both HanfuPay keys for this merchant": "首次配置或更换商户时，请同时填写商户私钥和平台公钥。",
  "HanfuPay saved credentials unavailable. Enter the credentials again": "无法读取已保存的密钥，请重新填写。",
  "Invalid HanfuPay V1 merchant key": "请填写汉付 API 信息页中的 32 位 MD5 商户密钥。",
  "Invalid HanfuPay authorization mode": "请选择可用的汉付接口版本。",
  "Enter the HanfuPay V1 merchant key": "首次配置、更换商户或切换传递方式时，请填写 MD5 商户密钥。",
  "HanfuPay rejected the V1 form request":
    "汉付拒绝了请求体方式。请核对商户号和 MD5 密钥，确认已启用兼容模式，或勾选使用 V1 查询参数后重试。",
  "HanfuPay rejected the V1 order query": "汉付拒绝了 V1 查单请求，请核对商户号、MD5 商户密钥和兼容模式。",
  "HanfuPay key storage unavailable": "保存密钥失败，请检查服务器的持久化存储。",
  "Invalid HanfuPay response signature": "汉付返回的数据未通过验签，请确认填写的是平台公钥。",
  "HanfuPay rejected the merchant request": "汉付拒绝了查询请求，请检查商户号、商户私钥和接口权限。",
  "HanfuPay merchant mismatch": "返回的订单或商户资料与当前商户号不符。",
  "HanfuPay merchant is not active": "商户尚未启用，请在汉付后台检查商户状态。",
  "HanfuPay connection failed": "无法连接汉付，请稍后重试。",
  "HanfuPay merchant request failed": "汉付商户接口暂时不可用，请稍后重试。",
  "HanfuPay synchronization failed": "汉付同步失败，请稍后重试。",
  "Expired HanfuPay response": "汉付响应已过期，请检查服务器时间。",
  "HanfuPay pagination stalled": "汉付返回了重复的订单页，请稍后重试。",
};

export function describeIssue(message: string, zh: boolean): string {
  if (zh && Object.hasOwn(connectorMessages, message)) return connectorMessages[message];
  if (zh && message.startsWith("Invalid HanfuPay")) return "汉付返回的订单数据格式异常，本次更新未保存。";
  const fx = message.match(/^Missing DATAOCEAN_FX_([A-Z0-9]+)_TO_([A-Z0-9]+);\s*(\S+)?/);
  if (fx) {
    const [, from, to, name] = fx;
    const provider = !name || name === "manual" ? (zh ? "手动收入" : "Manual") : name;
    return zh
      ? `${provider} 缺少 ${from} 兑 ${to} 的汇率。相关金额未计入折算结果。`
      : `${provider} amounts in ${from} are excluded because the ${from} to ${to} rate is missing.`;
  }
  const sync = message.match(/^(\S+) sync failed/);
  if (sync)
    return zh
      ? `${sync[1]} 最近同步失败，保留的数据可能已过期。`
      : `${sync[1]} last failed to sync. Stored data may be outdated.`;
  if (/Sub2API/i.test(message) && /timed out|timeout/i.test(message)) {
    return zh
      ? "Sub2API 请求超时，暂时无法获取用量和分成收入。"
      : "Sub2API timed out. Usage and earnings are temporarily unavailable.";
  }
  if (/^Sub2API.*unavailable/i.test(message))
    return zh
      ? "未能取得 Sub2API 数据，汇总不包含该渠道。"
      : "Sub2API data is unavailable and excluded from the total.";
  if (/Sub2API.*not configured/.test(message))
    return zh
      ? "尚未配置 Sub2API。请联系管理员检查连接设置。"
      : "Sub2API is not configured. Ask an admin to check the connection.";
  if (/^timeout exceeded when trying to connect|^Failed to fetch|^Load failed|^Request timed out/.test(message)) {
    return zh ? "暂时无法连接数据服务，请稍后重试。" : "The data service is unreachable. Please try again shortly.";
  }
  return message;
}
