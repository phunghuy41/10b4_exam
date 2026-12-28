import type { AiBudgetStatus } from '../src/types/index';

export const FREE_TIER_MODEL = 'gemini-4-hydrogen' as const;

// Bảo vệ nghiêm ngặt: KHÔNG BAO GIỜ tự động nâng cấp lên các model trả phí
export const PROHIBITED_PAID_MODELS = new Set([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-nano-banana-3',
  'gemini-3.1-flash-lite-image',
  'gemini-omni-1.2-flash',
  'genie-4',
  'lyria-3-clip-preview',
  'lyria-3-pro-preview',
]);

export interface AiBudgetPersistedState {
  dateKey: string;
  callsToday: number;
  cachedHitsToday: number;
  zeroCostLocalOpsToday: number;
  pausedByAdmin: boolean;
  quotaExhausted: boolean;
  quotaPausedReason?: string;
  quotaCooldownUntil?: string;
  lastErrorAt?: string;
}

export function getTodayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createDefaultAiBudgetState(now = new Date()): AiBudgetPersistedState {
  return {
    dateKey: getTodayDateKey(now),
    callsToday: 0,
    cachedHitsToday: 0,
    zeroCostLocalOpsToday: 0,
    pausedByAdmin: false,
    quotaExhausted: false,
  };
}

export function normalizeBudgetForToday(
  state: Partial<AiBudgetPersistedState> | undefined,
  now = new Date()
): AiBudgetPersistedState {
  const today = getTodayDateKey(now);
  if (!state || state.dateKey !== today) {
    return {
      dateKey: today,
      callsToday: 0,
      cachedHitsToday: 0,
      zeroCostLocalOpsToday: 0,
      pausedByAdmin: Boolean(state?.pausedByAdmin),
      quotaExhausted: false,
    };
  }

  let quotaExhausted = Boolean(state.quotaExhausted);
  let quotaPausedReason = state.quotaPausedReason;
  let quotaCooldownUntil = state.quotaCooldownUntil;

  if (quotaExhausted && quotaCooldownUntil) {
    const cooldownMs = Date.parse(quotaCooldownUntil);
    if (Number.isFinite(cooldownMs) && now.getTime() >= cooldownMs) {
      quotaExhausted = false;
      quotaPausedReason = undefined;
      quotaCooldownUntil = undefined;
    }
  }

  return {
    dateKey: today,
    callsToday: Math.max(0, Number(state.callsToday) || 0),
    cachedHitsToday: Math.max(0, Number(state.cachedHitsToday) || 0),
    zeroCostLocalOpsToday: Math.max(0, Number(state.zeroCostLocalOpsToday) || 0),
    pausedByAdmin: Boolean(state.pausedByAdmin),
    quotaExhausted,
    quotaPausedReason,
    quotaCooldownUntil,
    lastErrorAt: state.lastErrorAt,
  };
}

export function getConfiguredLimits(): { dailyLimit: number; rpmLimit: number } {
  const rawDaily = Number(process.env.GEMINI_DAILY_LIMIT || 120);
  const rawRpm = Number(process.env.GEMINI_RPM_LIMIT || 12);
  return {
    dailyLimit: Number.isFinite(rawDaily) && rawDaily > 0 ? Math.min(rawDaily, 1000) : 120,
    rpmLimit: Number.isFinite(rawRpm) && rawRpm > 0 ? Math.min(rawRpm, 15) : 12,
  };
}

export function assertFreeTierModelOnly(modelName: string): string {
  if (PROHIBITED_PAID_MODELS.has(modelName)) {
    throw new Error(
      `Hệ thống 10B4 khóa chế độ Free Tier (0đ): không cho phép dùng model trả phí "${modelName}".`
    );
  }
  return modelName;
}

export function isQuotaOrRateError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /429|RESOURCE_EXHAUSTED|QUOTA|RATE_LIMIT|limit.*exceeded/i.test(msg);
}

export function canConsumeAiCall(params: {
  state: AiBudgetPersistedState;
  recentCallTimestamps: number[];
  geminiConfigured: boolean;
  now?: Date;
  dailyLimit?: number;
  rpmLimit?: number;
}): { allowed: boolean; reason?: string; retryAfterSec?: number } {
  const now = params.now ?? new Date();
  const state = normalizeBudgetForToday(params.state, now);
  const limits = getConfiguredLimits();
  const dailyLimit = params.dailyLimit ?? limits.dailyLimit;
  const rpmLimit = params.rpmLimit ?? limits.rpmLimit;

  if (!params.geminiConfigured) {
    return {
      allowed: false,
      reason: 'Chưa cấu hình GEMINI_API_KEY ở máy chủ. Hệ thống đang chạy ở chế độ 0 đồng ngoại tuyến.',
    };
  }

  if (state.pausedByAdmin) {
    return {
      allowed: false,
      reason: 'Quản trị viên đã bật chế độ tạm dừng AI để bảo toàn hạn mức Free Tier.',
    };
  }

  if (state.quotaExhausted) {
    return {
      allowed: false,
      reason:
        state.quotaPausedReason ||
        'Hạn mức Gemini API Free Tier vừa đạt giới hạn. Chức năng AI tạm nghỉ để không phát sinh chi phí.',
    };
  }

  if (state.callsToday >= dailyLimit) {
    return {
      allowed: false,
      reason: `Đã đạt ngưỡng an toàn ${dailyLimit} lượt gọi/ngày của gói Free Tier. Hệ thống tự tạm dừng AI hôm nay và không chuyển sang gói trả phí.`,
    };
  }

  const windowStart = now.getTime() - 60_000;
  const callsInLastMinute = params.recentCallTimestamps.filter((ts) => ts >= windowStart);
  if (callsInLastMinute.length >= rpmLimit) {
    const oldest = callsInLastMinute[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + 60_000 - now.getTime()) / 1000));
    return {
      allowed: false,
      retryAfterSec,
      reason: `Đang giới hạn tối đa ${rpmLimit} lượt/phút để bảo vệ Free Tier. Vui lòng thử lại sau ${retryAfterSec} giây.`,
    };
  }

  return { allowed: true };
}

export function buildBudgetStatusSnapshot(params: {
  state: AiBudgetPersistedState;
  recentCallTimestamps: number[];
  geminiConfigured: boolean;
  now?: Date;
}): AiBudgetStatus {
  const now = params.now ?? new Date();
  const normalized = normalizeBudgetForToday(params.state, now);
  const { dailyLimit, rpmLimit } = getConfiguredLimits();
  const oneMinAgo = now.getTime() - 60_000;
  const callsLastMinute = params.recentCallTimestamps.filter((ts) => ts >= oneMinAgo).length;

  return {
    modelId: FREE_TIER_MODEL,
    freeTierOnly: true,
    paidUpgradeAllowed: false,
    geminiConfigured: params.geminiConfigured,
    pausedByAdmin: normalized.pausedByAdmin,
    quotaExhausted: normalized.quotaExhausted,
    quotaPausedReason: normalized.quotaPausedReason,
    quotaCooldownUntil: normalized.quotaCooldownUntil,
    dateKey: normalized.dateKey,
    callsToday: normalized.callsToday,
    dailyLimit,
    callsLastMinute,
    rpmLimit,
    cachedHitsToday: normalized.cachedHitsToday,
    zeroCostLocalOpsToday: normalized.zeroCostLocalOpsToday,
  };
}
