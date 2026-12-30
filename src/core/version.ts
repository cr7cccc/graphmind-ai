/**
 * 版本与界面宣称数字的单一来源：界面展示、文档与测试共用，避免“关于”对话框停留在旧版本号。
 * - SELFTEST_ITEM_COUNT 由 tests/phase15.test.ts 断言与 runSelfTest 实际返回条数一致。
 * - APP_VERSION 由 tests/phase15.test.ts 断言与 CHANGELOG 顶部版本一致。
 * - CLOUD_TUTOR_ENABLED 记录原托管 Cloud Agents 仍处于关闭状态。桌面版的用户自定义 API 独立配置。
 */
export const APP_VERSION = '1.0.10';
export const SELFTEST_ITEM_COUNT = 7;
export const CLOUD_TUTOR_ENABLED = false;
