import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  auditExtractionBatch,
  crossVerifyDraftItems,
  parseQuestionsDeterministically,
  scanSourceQuestionInventory,
} from './extractionAudit';
import { createApiApp } from './app';
import { signAdminToken } from './auth';

test('Feature 1: Missing options & empty prompt are flagged and blocked without guessing answers', () => {
  const rawOutline = `
--- Trang 1 ---
Câu 1: Câu hỏi đủ 4 phương án có gạch chân?
A. Đúng 1
[[GẠCH_CHÂN:B. Đáp án B]]
C. Phương án C
D. Phương án D

Câu 2: Câu hỏi bị thiếu phương án D (chỉ có 3 phương án)?
A. Lựa chọn A
B. Lựa chọn B
C. Lựa chọn C

Câu 3: Câu hỏi chưa có đáp án đúng nào?
A. Chọn A
B. Chọn B
C. Chọn C
D. Chọn D

Câu 4:
A. Phương án cho câu trống đề
B. Phương án B
  `.trim();

  const inv = scanSourceQuestionInventory(rawOutline);
  const parsed = parseQuestionsDeterministically(rawOutline, 'Trang 1', inv.answerKeyByNumber, 'kiem-duyet.txt');
  const verified = crossVerifyDraftItems(parsed, inv.blocksByScopedKey, inv.answerKeyByScopedKey, 'kiem-duyet.txt');
  const report = auditExtractionBatch(verified, inv.expectedSourceCount);

  assert.equal(verified.length, 4);
  assert.equal(verified[0].correctOption, 'B');
  assert.equal(verified[0].reviewStatus, 'identified');

  assert.equal(verified[1].reviewStatus, 'needs_review');
  assert.equal(verified[1].issueCategory, 'missing_options');

  assert.equal(verified[2].reviewStatus, 'unanswered');
  assert.equal(verified[2].correctOption, null, 'Must never invent an answer for unmarked questions');

  assert.equal(verified[3].reviewStatus, 'needs_review');
  assert.equal(verified[3].issueCategory, 'missing_content');

  assert.equal(report.canPublish, false);
  assert.ok(report.structuralIssues.length >= 2);
});

test('Feature 2, 3 & 4: Reports 5-category + 3-status RBAC workflow & progress bookmark/wrong persistence', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  const dbPath = path.resolve(process.cwd(), 'data', 'db.json');
  const hadDb = fs.existsSync(dbPath);
  const originalDb = hadDb ? fs.readFileSync(dbPath) : null;

  const app = createApiApp();
  const server = app.listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const adminToken = signAdminToken('Admin QA', 'qa@10b4.local');

    // Seed a temporary question in isolated local db.json (seedData intentionally starts empty)
    const createSubRes = await fetch(`${baseUrl}/api/subjects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Sinh học QA',
        code: 'SINHQA',
        description: 'Môn test tạm',
      }),
    });
    assert.equal(createSubRes.status, 201);
    const createdSub = (await createSubRes.json()) as { id: string };

    const createQRes = await fetch(`${baseUrl}/api/questions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        subjectId: createdSub.id,
        type: 'multiple_choice',
        prompt: 'Câu 1: Đơn vị cấu tạo cơ bản của cơ thể sống?',
        options: [
          { key: 'A', text: 'Nguyên tử' },
          { key: 'B', text: 'Tế bào' },
          { key: 'C', text: 'Phân tử' },
          { key: 'D', text: 'Mô' },
        ],
        correctOption: 'B',
        published: true,
      }),
    });
    assert.equal(createQRes.status, 201);
    const sampleQ = (await createQRes.json()) as { id: string; subjectId: string; documentId?: string };

    // 1. Unauthenticated admin reports read must be rejected
    const unauthReports = await fetch(`${baseUrl}/api/reports`);
    assert.equal(unauthReports.status, 401);

    // 2. Student submits report with new 'missing_options' category + deviceId + profileKey
    const createReportRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questionId: sampleQ.id,
        documentId: sampleQ.documentId,
        profileKey: 'qa_student',
        deviceId: 'dev_qa_report_test_01',
        reporterName: 'Nguyễn Minh',
        reasonCategory: 'missing_options',
        description: 'Câu hỏi hiển thị thiếu phương án D.',
      }),
    });
    assert.equal(createReportRes.status, 201);
    const createdReport = (await createReportRes.json()) as {
      id: string;
      reasonCategory: string;
      status: string;
      profileKey?: string;
      deviceId?: string;
    };
    assert.equal(createdReport.reasonCategory, 'missing_options');
    assert.equal(createdReport.status, 'open');
    assert.equal(createdReport.profileKey, 'qa_student');
    assert.equal(createdReport.deviceId, 'dev_qa_report_test_01');

    // 3. Unauthenticated PATCH report must fail 401
    const unauthPatch = await fetch(`${baseUrl}/api/reports/${createdReport.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(unauthPatch.status, 401);

    // 4. Admin transitions open -> in_progress -> resolved
    const inProgressRes = await fetch(`${baseUrl}/api/reports/${createdReport.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'in_progress', adminNote: 'Đang đối chiếu PDF gốc' }),
    });
    assert.equal(inProgressRes.status, 200);
    const inProgressJson = (await inProgressRes.json()) as { status: string; resolvedAt?: string };
    assert.equal(inProgressJson.status, 'in_progress');
    assert.equal(inProgressJson.resolvedAt, undefined);

    const resolvedRes = await fetch(`${baseUrl}/api/reports/${createdReport.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'resolved', adminNote: 'Đã bổ sung phương án D' }),
    });
    assert.equal(resolvedRes.status, 200);
    const resolvedJson = (await resolvedRes.json()) as { status: string; resolvedAt?: string };
    assert.equal(resolvedJson.status, 'resolved');
    assert.ok(resolvedJson.resolvedAt);

    // 5. Progress sync round-trip persists bookmarks, wrongRecords, and attemptLog
    const putProgressRes = await fetch(`${baseUrl}/api/progress/qa_student`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentName: 'Nguyễn Minh',
        statsByQuestion: {},
        recentSessions: [],
        notesByQuestion: {},
        bookmarkedIds: [sampleQ.id, sampleQ.id],
        wrongRecords: {
          [sampleQ.id]: {
            questionId: sampleQ.id,
            selectedAnswerText: 'A. Sai',
            correctAnswerText: 'B. Đúng',
            wrongAt: '2026-12-12T10:00:00Z',
            resolved: false,
          },
        },
        attemptLog: [
          {
            questionId: sampleQ.id,
            subjectId: sampleQ.subjectId,
            isCorrect: false,
            at: '2026-12-12T10:00:00Z',
          },
        ],
      }),
    });
    assert.equal(putProgressRes.status, 200);

    const getProgressRes = await fetch(`${baseUrl}/api/progress/qa_student`);
    assert.equal(getProgressRes.status, 200);
    const loaded = (await getProgressRes.json()) as {
      bookmarkedIds?: string[];
      wrongRecords?: Record<string, { selectedAnswerText: string; resolved: boolean }>;
      attemptLog?: Array<{ questionId: string; isCorrect: boolean }>;
    };
    assert.deepEqual(loaded.bookmarkedIds, [sampleQ.id]);
    assert.equal(loaded.wrongRecords?.[sampleQ.id]?.selectedAnswerText, 'A. Sai');
    assert.equal(loaded.attemptLog?.length, 1);

    // 6. /api/auth/status returns HTTP 200 both unauthenticated & authenticated, plus /api/bootstrap with admin token
    const authStatusAnon = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(authStatusAnon.status, 200);
    const anonPayload = (await authStatusAnon.json()) as { isAuthenticated: boolean };
    assert.equal(anonPayload.isAuthenticated, false);

    const authStatusAdmin = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(authStatusAdmin.status, 200);
    const adminPayload = (await authStatusAdmin.json()) as { isAuthenticated: boolean; adminEmail?: string };
    assert.equal(adminPayload.isAuthenticated, true);
    assert.equal(adminPayload.adminEmail, 'qa@10b4.local');

    const adminBootstrapRes = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminBootstrapRes.status, 200);
    const adminBootstrapJson = (await adminBootstrapRes.json()) as { aiBudget?: { modelId: string } };
    assert.ok(adminBootstrapJson.aiBudget?.modelId);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (originalDb !== null) {
      fs.writeFileSync(dbPath, originalDb);
    } else if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
    }
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevServiceKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceKey;
  }
});
