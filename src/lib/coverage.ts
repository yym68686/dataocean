export function describeIssue(message: string, zh: boolean): string {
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
