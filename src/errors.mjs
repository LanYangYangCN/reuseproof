// 两个叶子错误类型：用法错误（命令行/JSON 读入）与策略/场景错误（输入不合法）。
// 都由 CLI 层映射到退出码 2，不在这里调用 process.exit()。
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export class PolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PolicyError';
  }
}
