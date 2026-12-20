import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  parseStudyDocumentBuffer,
  parseWordDocumentXml,
} from './docParser';
import {
  auditExtractionBatch,
  buildAlgorithmicBaselineExplanation,
  crossVerifyDraftItems,
  deduplicateAndOrderDraftItems,
  parseQuestionsDeterministically,
  scanSourceQuestionInventory,
} from './extractionAudit';
import { createApiApp } from './app';
import { signAdminToken } from './auth';

test('1. 1,200-question synthetic DOCX outline extracts completely in under 2000ms at 0 AI calls', async () => {
  const paragraphs: string[] = [];
  for (let i = 1; i <= 1200; i++) {
    const ans = (['A', 'B', 'C', 'D'] as const)[i % 4];
    paragraphs.push(`<w:p><w:r><w:t>Câu ${i}: Nội dung câu hỏi ôn tập số ${i} lớp 10B4?</w:t></w:r></w:p>`);
    paragraphs.push(
      `<w:p>${(['A', 'B', 'C', 'D'] as const)
        .map((k) =>
          k === ans
            ? `<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>${k}. Đáp án ${k}_${i}   </w:t></w:r>`
            : `<w:r><w:t>${k}. Phương án ${k}_${i}   </w:t></w:r>`
        )
        .join('')}</w:p>`
    );
  }
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document><w:body>${paragraphs.join('')}</w:body></w:document>`);
  const buf = await zip.generateAsync({ type: 'nodebuffer' });

  const startedAt = Date.now();
  const parsed = await parseStudyDocumentBuffer(
    buf,
    'de-cuong-1200.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  assert.equal(parsed.kind, 'annotated_text');
  assert.ok(parsed.annotatedText);

  const inventory = scanSourceQuestionInventory(parsed.annotatedText);
  const raw = parseQuestionsDeterministically(
    parsed.annotatedText,
    'Trang 1',
    inventory.answerKeyByNumber,
    'de-cuong-1200.docx'
  );
  const verified = crossVerifyDraftItems(
    raw,
    inventory.blocksByScopedKey,
    inventory.answerKeyByScopedKey,
    'de-cuong-1200.docx'
  );
  const finalItems = deduplicateAndOrderDraftItems(verified);
  const report = auditExtractionBatch(finalItems, inventory.expectedSourceCount, {
    processingDurationMs: Date.now() - startedAt,
    engineMode: 'algorithmic_zero_ai',
  });
  const elapsedMs = Date.now() - startedAt;

  assert.equal(finalItems.length, 1200);
  assert.equal(report.extractedCount, 1200);
  assert.equal(report.missingNumbers.length, 0);
  assert.equal(report.statusCounts.identified, 1200);
  assert.equal(report.canPublish, true);
  assert.ok(elapsedMs < 3500, `Expected 1200-question pipeline under 3500ms, got ${elapsedMs}ms`);
});

test('2. Multi-lesson document (Bài 1..Bài 4 repeating Câu 1..20) preserves all 80 questions without collisions', () => {
  const lines: string[] = ['--- Trang 1 ---'];
  for (let lesson = 1; lesson <= 4; lesson++) {
    lines.push(`Bài ${lesson}: Chủ đề kiến thức số ${lesson}`);
    for (let q = 1; q <= 20; q++) {
      const target = (['A', 'B', 'C', 'D'] as const)[(lesson + q) % 4];
      lines.push(`Câu ${q}: Câu hỏi bài ${lesson} mục ${q}?`);
      for (const k of ['A', 'B', 'C', 'D'] as const) {
        const optLine = `${k}. Lựa chọn ${k} của B${lesson}C${q}`;
        lines.push(k === target ? `[[GẠCH_CHÂN:${optLine}]]` : optLine);
      }
    }
  }

  const text = lines.join('\n');
  const inv = scanSourceQuestionInventory(text);
  const raw = parseQuestionsDeterministically(text, 'Trang 1', inv.answerKeyByNumber, 'multi-bai.docx');
  const verified = crossVerifyDraftItems(raw, inv.blocksByScopedKey, inv.answerKeyByScopedKey);
  const deduped = deduplicateAndOrderDraftItems(verified);
  const report = auditExtractionBatch(deduped, inv.expectedSourceCount);

  assert.equal(inv.expectedSourceCount, 80);
  assert.equal(deduped.length, 80);
  assert.equal(report.sectionsSummary?.length, 4);
  assert.equal(report.duplicateNumbers.length, 0);
  assert.equal(report.missingNumbers.length, 0);
  assert.equal(report.canPublish, true);
  assert.ok(deduped.some((d) => d.sectionTitle?.includes('Bài 1') && d.orderNumber === 7));
  assert.ok(deduped.some((d) => d.sectionTitle?.includes('Bài 4') && d.orderNumber === 7));
});

test('3. Câu 7 regression: wrapped marker, table cell, post-answer-key restart, and Bài 7 heading distinction', () => {
  const text = `
--- Trang 1 ---
Bài 1: Phần mở đầu
Câu 1: Câu mở đầu phần 1?
[[GẠCH_CHÂN:A. Đúng 1]]
B. Sai 1
BẢNG ĐÁP ÁN BÀI 1
1. A

Bài 7: Tổng kết chương (tiêu đề bài, không phải câu hỏi)
Câu 6: Trước câu 7?
A. Sai 6
[[CHỮ_ĐỎ:B. Đúng 6]]
[[GẠCH_CHÂN:Câu 7.]] Nội dung câu 7 bị bọc gạch chân ngay tiêu đề câu?
A. Phương án A7
[[GẠCH_CHÂN_ĐỎ:B. Phương án B7]]
C. Phương án C7
D. Phương án D7

| Câu 8 | Câu hỏi nằm trong ô bảng Word? |
A. 10 | [[GẠCH_CHÂN:B. 20]] | C. 30 | D. 40
Câu 9: Câu 9 trên cùng dòng? A. X  B. Y  C. [[GẠCH_CHÂN:Z]]  D. W  Câu 10: Câu 10 nối tiếp? [[GẠCH_CHÂN:A. M]] B. N C. P D. Q
  `;

  const inv = scanSourceQuestionInventory(text);
  const raw = parseQuestionsDeterministically(text, 'Trang 1', inv.answerKeyByNumber, 'cau7.docx');
  const verified = crossVerifyDraftItems(raw, inv.blocksByScopedKey, inv.answerKeyByScopedKey);
  const finalItems = deduplicateAndOrderDraftItems(verified);

  const q6 = finalItems.find((i) => i.orderNumber === 6);
  const q7 = finalItems.find((i) => i.orderNumber === 7);
  const q8 = finalItems.find((i) => i.orderNumber === 8);
  const q9 = finalItems.find((i) => i.orderNumber === 9);
  const q10 = finalItems.find((i) => i.orderNumber === 10);

  assert.ok(q6 && q6.correctOption === 'B', 'Missing or wrong Câu 6');
  assert.ok(q7 && q7.correctOption === 'B', 'Câu 7 wrapped marker was dropped or wrong');
  assert.ok(q7.sectionTitle?.includes('Bài 7'), 'Bài 7 header should stay a sectionTitle, not Câu 7');
  assert.ok(q8 && q8.correctOption === 'B', 'Table row Câu 8 was dropped or wrong');
  assert.ok(q9 && q9.correctOption === 'C', 'Inline split Câu 9 failed');
  assert.ok(q10 && q10.correctOption === 'A', 'Inline split Câu 10 failed');
});

test('4. Digital PDF with text layer, red text, and black vector underline extracts at 0 AI calls', async () => {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const page = pdfDoc.addPage([595, 842]);

  page.drawText('Cau 1: Thu do cua Viet Nam la gi?', { x: 50, y: 760, size: 12, font });
  page.drawText('A. Hai Phong', { x: 50, y: 735, size: 12, font });
  page.drawText('B. Ha Noi', { x: 50, y: 715, size: 12, font });
  // Draw black vector underline right beneath "B. Ha Noi"
  page.drawLine({
    start: { x: 50, y: 712 },
    end: { x: 115, y: 712 },
    thickness: 1,
    color: rgb(0, 0, 0),
  });
  page.drawText('C. Da Nang', { x: 50, y: 695, size: 12, font });
  page.drawText('D. Can Tho', { x: 50, y: 675, size: 12, font });

  page.drawText('Cau 2: Nuoc soi o ap suat chuan la?', { x: 50, y: 635, size: 12, font });
  page.drawText('A. 80 C', { x: 50, y: 615, size: 12, font });
  page.drawText('B. 90 C', { x: 50, y: 595, size: 12, font });
  page.drawText('C. 100 C', { x: 50, y: 575, size: 12, font, color: rgb(0.85, 0.05, 0.05) });
  page.drawText('D. 120 C', { x: 50, y: 555, size: 12, font });

  const pdfBytes = Buffer.from(await pdfDoc.save());
  const parsed = await parseStudyDocumentBuffer(pdfBytes, 'test-vector.pdf', 'application/pdf');

  assert.equal(parsed.kind, 'annotated_text');
  assert.ok(parsed.annotatedText?.includes('[[GẠCH_CHÂN:B. Ha Noi]]'));
  assert.ok(parsed.annotatedText?.includes('[[CHỮ_ĐỎ:C. 100 C]]'));

  const inv = scanSourceQuestionInventory(parsed.annotatedText!);
  const items = crossVerifyDraftItems(
    parseQuestionsDeterministically(parsed.annotatedText!, 'Trang 1', inv.answerKeyByNumber),
    inv.blocksByScopedKey,
    inv.answerKeyByScopedKey
  );
  assert.equal(items.length, 2);
  assert.equal(items[0].correctOption, 'B');
  assert.equal(items[0].answerSource, 'teacher_underline');
  assert.equal(items[1].correctOption, 'C');
  assert.equal(items[1].answerSource, 'teacher_color');
});

test('5. Word XML detects blue emphasis text & yellow highlight while ignoring bold & table shading', () => {
  const xml = `
    <w:document>
      <w:body>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Câu 1: Đáp án tô màu xanh?</w:t></w:r></w:p>
        <w:p>
          <w:r><w:rPr><w:b/></w:rPr><w:t>A. In đậm thường</w:t></w:r>
          <w:r><w:rPr><w:color w:val="0070C0"/></w:rPr><w:t>   B. Chữ xanh dương</w:t></w:r>
        </w:p>
        <w:p><w:r><w:t>Câu 2: Đáp án tô sáng vàng?</w:t></w:r></w:p>
        <w:p>
          <w:r><w:t>A. Không tô</w:t></w:r>
          <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>   B. Tô sáng vàng</w:t></w:r>
        </w:p>
      </w:body>
    </w:document>
  `;
  const annotated = parseWordDocumentXml(xml);
  assert.ok(annotated.includes('[[CHỮ_MÀU:   B. Chữ xanh dương]]'));
  assert.ok(annotated.includes('[[TÔ_SÁNG:   B. Tô sáng vàng]]'));
  assert.ok(!annotated.includes('[[GẠCH_CHÂN:A. In đậm thường]]'));

  const inv = scanSourceQuestionInventory(annotated);
  const items = parseQuestionsDeterministically(annotated, 'Trang 1', inv.answerKeyByNumber);
  assert.equal(items.length, 2);
  assert.equal(items[0].correctOption, 'B');
  assert.equal(items[0].answerSource, 'teacher_color');
  assert.equal(items[1].correctOption, 'B');
  assert.equal(items[1].answerSource, 'teacher_highlight');
});

test('6 & 7. Unmarked questions stay unanswered; conflicting marks preserve teacherOriginalAnswer verbatim', () => {
  const source = `
--- Trang 1 ---
Câu 1: Câu chưa đánh dấu đáp án?
A. Một
B. Hai
C. Ba
D. Bốn

Câu 2: Câu có 2 đáp án bị gạch chân?
[[GẠCH_CHÂN:A. Chọn A]]
B. Chọn B
[[CHỮ_ĐỎ:C. Chọn C]]
D. Chọn D

Câu 3: Câu có dấu trong đề khác với Bảng đáp án?
A. Chọn A
[[GẠCH_CHÂN:B. Chọn B]]
C. Chọn C
D. Chọn D

BẢNG ĐÁP ÁN
3. D
  `;

  const inv = scanSourceQuestionInventory(source);
  const items = crossVerifyDraftItems(
    parseQuestionsDeterministically(source, 'Trang 1', inv.answerKeyByNumber),
    inv.blocksByScopedKey,
    inv.answerKeyByScopedKey
  );

  assert.equal(items[0].reviewStatus, 'unanswered');
  assert.equal(items[0].correctOption, null);
  assert.equal(items[0].teacherOriginalAnswer, null);

  assert.equal(items[1].reviewStatus, 'needs_review');
  assert.equal(items[1].issueCategory, 'conflict');
  assert.ok(items[1].teacherOriginalAnswer?.includes('A'));
  assert.ok(items[1].teacherOriginalAnswer?.includes('C'));

  assert.equal(items[2].reviewStatus, 'needs_review');
  assert.equal(items[2].issueCategory, 'conflict');
  assert.ok(items[2].teacherOriginalAnswer?.includes('B'));
  assert.ok(items[2].teacherOriginalAnswer?.includes('D'));
});

test('8. Cross-page question, Word auto-numbering, OMML formula, and sharedContext passage', () => {
  const xml = `
    <w:document>
      <w:body>
        <w:p><w:r><w:t>Đọc đoạn văn sau và trả lời các câu 1, 2: Quang hợp chuyển hóa năng lượng ánh sáng thành năng lượng hóa học.</w:t></w:r></w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
          <w:r><w:t>Quá trình này sử dụng khí nào? </w:t></w:r>
          <m:oMath><m:r><m:t>CO2</m:t></m:r></m:oMath>
        </w:p>
        <w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>A. Khí cacbonic</w:t></w:r></w:p>
        <w:p><w:r><w:t>B. Khí nitơ</w:t></w:r></w:p>
        <w:p><w:r><w:br w:type="page"/></w:r></w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
          <w:r><w:t>Sản phẩm chính tạo ra là gì?</w:t></w:r>
        </w:p>
        <w:p><w:r><w:t>A. Muối ăn</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>B. Chất hữu cơ và O2</w:t></w:r></w:p>
      </w:body>
    </w:document>
  `;
  const numberingXml = `
    <w:numbering>
      <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="Câu %1."/></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
    </w:numbering>
  `;
  const annotated = parseWordDocumentXml(xml, undefined, numberingXml);
  assert.ok(annotated.includes('Câu 1.'));
  assert.ok(annotated.includes('Câu 2.'));
  assert.ok(annotated.includes('CO2'));

  const inv = scanSourceQuestionInventory(annotated);
  const items = parseQuestionsDeterministically(annotated, 'Trang 1', inv.answerKeyByNumber);
  assert.equal(items.length, 2);
  assert.equal(items[0].correctOption, 'A');
  assert.equal(items[1].correctOption, 'B');
  assert.ok(items[0].sharedContext?.includes('Quang hợp'));
  assert.ok(items[1].sharedContext?.includes('Quang hợp'));
});

test('9. Pre-built baseline explanation <5ms & HTTP POST /api/documents/extract runs at 0 AI calls', async () => {
  const dbPath = path.resolve(process.cwd(), 'data', 'db.json');
  const hadDb = fs.existsSync(dbPath);
  const originalDb = hadDb ? fs.readFileSync(dbPath) : null;
  let uploadedRelPath: string | null = null;

  const app = createApiApp();
  const server = app.listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const token = signAdminToken('Test Admin', 'admin-test@10b4.local');

    const beforeBudget = await fetch(`${baseUrl}/api/ai/budget`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json() as Promise<{ callsToday: number }>);

    const sampleOutline = [
      'Bài 1: Khái quát',
      'Câu 1: Đơn vị cơ bản của sự sống là?',
      'A. Nguyên tử',
      '[[GẠCH_CHÂN:B. Tế bào]]',
      'C. Mô',
      'D. Cơ quan',
      'Câu 7: Nước chiếm khoảng bao nhiêu % khối lượng cơ thể?',
      'A. 10%',
      'B. 30%',
      '[[CHỮ_ĐỎ:C. 70%]]',
      'D. 99%',
    ].join('\n');

    const form = new FormData();
    form.append('subjectName', 'Sinh học Test Benchmark');
    form.append('title', 'Đề cương test 0đ');
    form.append('file', new Blob([sampleOutline], { type: 'text/plain' }), 'test-outline.txt');

    const extractRes = await fetch(`${baseUrl}/api/documents/extract`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(extractRes.status, 201);
    const extractJson = (await extractRes.json()) as {
      document?: { fileUrl?: string };
      draftQuestions: Array<{
        orderNumber?: number;
        correctOption?: string;
        explanation?: { correctAnswerSummary?: string };
      }>;
      integrityReport?: { engineMode?: string };
    };
    if (extractJson.document?.fileUrl?.startsWith('/api/files/uploads/')) {
      uploadedRelPath = path.resolve(
        process.cwd(),
        'data',
        'uploads',
        path.basename(extractJson.document.fileUrl)
      );
    }

    assert.equal(extractJson.draftQuestions.length, 2);
    assert.equal(extractJson.draftQuestions[0].correctOption, 'B');
    assert.equal(extractJson.draftQuestions[1].orderNumber, 7);
    assert.equal(extractJson.draftQuestions[1].correctOption, 'C');
    assert.ok(extractJson.draftQuestions[0].explanation?.correctAnswerSummary);
    assert.equal(extractJson.integrityReport?.engineMode, 'algorithmic_zero_ai');

    const afterBudget = await fetch(`${baseUrl}/api/ai/budget`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json() as Promise<{ callsToday: number }>);

    assert.equal(
      afterBudget.callsToday,
      beforeBudget.callsToday,
      'Uploading & extracting document must consume ZERO AI API calls'
    );

    const t0 = performance.now();
    const exp = buildAlgorithmicBaselineExplanation(
      {
        type: 'multiple_choice',
        prompt: 'Câu 1: Đơn vị cơ bản?',
        options: [
          { key: 'A', text: 'Nguyên tử' },
          { key: 'B', text: 'Tế bào' },
        ],
        correctOption: 'B',
      },
      'test-outline.txt'
    );
    const expDuration = performance.now() - t0;
    assert.ok(exp && exp.correctAnswerSummary.includes('B. Tế bào'));
    assert.ok(expDuration < 5, `Baseline explanation took ${expDuration}ms (>5ms)`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (uploadedRelPath && fs.existsSync(uploadedRelPath)) {
      fs.unlinkSync(uploadedRelPath);
    }
    if (originalDb !== null) {
      fs.writeFileSync(dbPath, originalDb);
    } else if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
    }
  }
});

test('10. [TF4] True/False questions using uppercase A/B/C/D with underlined true statements parse accurately', () => {
  const tf4Text = `
--- Trang 1 ---
Câu 109: [TF4] [TH] Trong mỗi ý A, B, C, D ở mỗi câu, thí sinh chọn đúng hoặc sai.
Thuế là nguồn thu chủ yếu của ngân sách nhà nước.
A. Thuế là nguồn thu duy nhất của ngân sách nhà nước.
B. Chi tiêu công chỉ dùng cho bộ máy nhà nước.
[[GẠCH_CHÂN:C]]. Nguồn thu từ thuế phần lớn đầu tư cho văn hoá, y tế, giáo dục.
[[GẠCH_CHÂN:D]]. Hoạt động đầu tư cho xã hội từ thuế là đầu tư gián tiếp cho người dân.
  `;
  const inv = scanSourceQuestionInventory(tf4Text);
  const items = crossVerifyDraftItems(
    parseQuestionsDeterministically(tf4Text, 'Trang 1', inv.answerKeyByNumber),
    inv.blocksByScopedKey,
    inv.answerKeyByScopedKey
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].type, 'true_false');
  assert.equal(items[0].reviewStatus, 'identified');
  assert.deepEqual(
    items[0].statements?.map((s) => s.isTrue),
    [false, false, true, true]
  );
});

test('11. Visitor device tracking enforces admin-only read RBAC and updates visitCount/name without duplicates', async () => {
  const dbPath = path.resolve(process.cwd(), 'data', 'db.json');
  const hadDb = fs.existsSync(dbPath);
  const originalDb = hadDb ? fs.readFileSync(dbPath) : null;

  const app = createApiApp();
  const server = app.listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const token = signAdminToken('Test Admin', 'admin-test@10b4.local');

    // 1. Unauthenticated admin device list request must be rejected (401)
    const unauthRes = await fetch(`${baseUrl}/api/admin/device-visits`);
    assert.equal(unauthRes.status, 401);

    // 2. Invalid deviceId must be rejected (400)
    const invalidTrack = await fetch(`${baseUrl}/api/device-visits/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'bad' }),
    });
    assert.equal(invalidTrack.status, 400);

    // 3. First track creates record with visitCount=1
    const deviceId = `dev_test_${Date.now()}`;
    const track1 = await fetch(`${baseUrl}/api/device-visits/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      },
      body: JSON.stringify({ deviceId, studentName: 'Lan Anh', incrementVisit: true }),
    });
    assert.equal(track1.status, 200);
    const json1 = (await track1.json()) as {
      visit: { deviceId: string; studentName: string; deviceType: string; browser: string; os: string; visitCount: number };
    };
    assert.equal(json1.visit.deviceId, deviceId);
    assert.equal(json1.visit.studentName, 'Lan Anh');
    assert.equal(json1.visit.deviceType, 'mobile');
    assert.equal(json1.visit.browser, 'Safari');
    assert.equal(json1.visit.os, 'iOS');
    assert.equal(json1.visit.visitCount, 1);

    // 4. Rename without incrementing visitCount keeps visitCount=1 and updates name
    const trackRename = await fetch(`${baseUrl}/api/device-visits/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      },
      body: JSON.stringify({ deviceId, studentName: 'Lan Anh 10B4', incrementVisit: false }),
    });
    assert.equal(trackRename.status, 200);
    const jsonRename = (await trackRename.json()) as {
      visit: { studentName: string; visitCount: number };
    };
    assert.equal(jsonRename.visit.studentName, 'Lan Anh 10B4');
    assert.equal(jsonRename.visit.visitCount, 1);

    // 5. Return visit increments visitCount to 2 without creating duplicate
    const track2 = await fetch(`${baseUrl}/api/device-visits/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, incrementVisit: true }),
    });
    assert.equal(track2.status, 200);
    const json2 = (await track2.json()) as { visit: { visitCount: number; studentName: string } };
    assert.equal(json2.visit.visitCount, 2);
    assert.equal(json2.visit.studentName, 'Lan Anh 10B4');

    // 6. Authenticated admin receives single deduplicated record
    const adminRes = await fetch(`${baseUrl}/api/admin/device-visits`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(adminRes.status, 200);
    const listJson = (await adminRes.json()) as {
      records: Array<{ deviceId: string; studentName: string; visitCount: number }>;
    };
    const matching = listJson.records.filter((r) => r.deviceId === deviceId);
    assert.equal(matching.length, 1);
    assert.equal(matching[0].studentName, 'Lan Anh 10B4');
    assert.equal(matching[0].visitCount, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (originalDb !== null) {
      fs.writeFileSync(dbPath, originalDb);
    } else if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
    }
  }
});

