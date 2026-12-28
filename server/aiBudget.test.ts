import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFreeTierModelOnly,
  buildBudgetStatusSnapshot,
  canConsumeAiCall,
  createDefaultAiBudgetState,
  FREE_TIER_MODEL,
  isQuotaOrRateError,
  normalizeBudgetForToday,
} from './aiBudget';
import { buildZeroCostWrongAnswerExplanation } from './aiExtractor';

test('assertFreeTierModelOnly permits Free Tier model and blocks paid models', () => {
  assert.equal(assertFreeTierModelOnly(FREE_TIER_MODEL), 'gemini-4-hydrogen');
  assert.throws(() => assertFreeTierModelOnly('gemini-4-neon'), /Free Tier/);
  assert.throws(() => assertFreeTierModelOnly('gemini-4-carbon'), /Free Tier/);
});

test('canConsumeAiCall blocks when paused by Admin or when daily/RPM limit reached', () => {
  const now = new Date(2026, 11, 12, 10, 0, 0);
  const base = createDefaultAiBudgetState(now);

  assert.equal(
    canConsumeAiCall({
      state: base,
      recentCallTimestamps: [],
      geminiConfigured: true,
      now,
      dailyLimit: 120,
      rpmLimit: 12,
    }).allowed,
    true
  );

  // Admin paused
  const pausedCheck = canConsumeAiCall({
    state: { ...base, pausedByAdmin: true },
    recentCallTimestamps: [],
    geminiConfigured: true,
    now,
  });
  assert.equal(pausedCheck.allowed, false);
  assert.match(pausedCheck.reason || '', /tạm dừng AI/);

  // Daily limit reached
  const dailyCheck = canConsumeAiCall({
    state: { ...base, callsToday: 120 },
    recentCallTimestamps: [],
    geminiConfigured: true,
    now,
    dailyLimit: 120,
  });
  assert.equal(dailyCheck.allowed, false);
  assert.match(dailyCheck.reason || '', /120 lượt/);

  // RPM limit reached
  const recent = Array.from({ length: 12 }, (_, idx) => now.getTime() - (12 - idx) * 1000);
  const rpmCheck = canConsumeAiCall({
    state: base,
    recentCallTimestamps: recent,
    geminiConfigured: true,
    now,
    rpmLimit: 12,
  });
  assert.equal(rpmCheck.allowed, false);
  assert.ok((rpmCheck.retryAfterSec || 0) >= 1);
});

test('normalizeBudgetForToday resets daily count on midnight rollover while preserving admin pause', () => {
  const yesterday = new Date(2026, 11, 11, 22, 0, 0);
  const today = new Date(2026, 11, 12, 7, 0, 0);
  const state = {
    ...createDefaultAiBudgetState(yesterday),
    callsToday: 118,
    cachedHitsToday: 40,
    pausedByAdmin: true,
    quotaExhausted: true,
  };

  const rolled = normalizeBudgetForToday(state, today);
  assert.equal(rolled.dateKey, '2026-12-12');
  assert.equal(rolled.callsToday, 0);
  assert.equal(rolled.cachedHitsToday, 0);
  assert.equal(rolled.pausedByAdmin, true);
  assert.equal(rolled.quotaExhausted, false);
});

test('buildBudgetStatusSnapshot never allows paid upgrades', () => {
  const now = new Date(2026, 11, 12, 9, 0, 0);
  const snap = buildBudgetStatusSnapshot({
    state: createDefaultAiBudgetState(now),
    recentCallTimestamps: [now.getTime() - 5_000],
    geminiConfigured: true,
    now,
  });
  assert.equal(snap.freeTierOnly, true);
  assert.equal(snap.paidUpgradeAllowed, false);
  assert.equal(snap.modelId, 'gemini-4-hydrogen');
  assert.equal(snap.callsLastMinute, 1);
});


test('isQuotaOrRateError detects 429 RESOURCE_EXHAUSTED responses accurately', () => {
  assert.equal(isQuotaOrRateError(new Error('429 RESOURCE_EXHAUSTED: Quota exceeded')), true);
  assert.equal(isQuotaOrRateError(new Error('Network timeout')), false);
});

test('buildZeroCostWrongAnswerExplanation produces complete study guidance without external API calls', () => {
  const res = buildZeroCostWrongAnswerExplanation({
    subjectName: 'Vật lí 10',
    correctAnswerText: 'A. A = F.s.cos(alpha)',
    studentAnswerText: 'B. A = F/s',
    markingEvidence: 'Gạch chân đáp án A',
    sourceDocName: 'de-cuong-vat-li.docx',
    sourcePage: 'Trang 2',
  });
  assert.equal(res.zeroCostFallback, true);
  assert.equal(res.correctAnswerSummary, 'A. A = F.s.cos(alpha)');
  assert.match(res.officialAnswerNote || '', /Gạch chân đáp án A/);
  assert.match(res.curriculumReference, /Trang 2/);
});
