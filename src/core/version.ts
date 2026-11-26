/**
 * 版本与界面宣称数字的单一来源：界面展示、文档与测试共用，避免“关于”对话框停留在旧版本号。
 * - SELFTEST_ITEM_COUNT 由 tests/phase15.test.ts 断言与 runSelfTest 实际返回条数一致。
 * - APP_VERSION 由 tests/phase15.test.ts 断言与 CHANGELOG 顶部版本一致。
 * - CLOUD_TUTOR_ENABLED：V1.0.0 正式发布冻结项。Cloud Agents 讲解/视觉后端从未获得开通授权
 *   （阶段09、10 的用户决策：仅离线规则模式），因此公开版不发起注定失败的云端请求；
 *   教学助手的全部回答由本地几何引擎数据 + 结构化规则生成，界面徽章如实显示“规则讲解模式”。
 *   将来若获得授权，仅需把该标志改为 true（云端代理路径与失败回退逻辑已就绪并保留在代码中）。
 */
export const APP_VERSION = '1.0.0';
export const SELFTEST_ITEM_COUNT = 7;
export const CLOUD_TUTOR_ENABLED = false;
