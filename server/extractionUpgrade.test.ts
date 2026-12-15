import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  auditExtractionBatch,
  crossVerifyDraftItems,
  deduplicateAndOrderDraftItems,
  parseQuestionsDeterministically,
  scanSourceQuestionInventory,
} from './extractionAudit.ts';
import { parseWordDocumentXml, serializePdfPageRuns } from './docParser.ts';
import { evaluateShortAnswer } from '../src/utils/quizLogic.ts';
import { classifyDraftModeration } from '../src/utils/moderationLogic.ts';

function runPipeline(annotatedText: string, fileName = 'benchmark.docx') {
  const inventory = scanSourceQuestionInventory(annotatedText);
  const raw = parseQuestionsDeterministically(
    annotatedText,
    'Trang 1',
    inventory.answerKeyByNumber,
    fileName
  );
  const verified = crossVerifyDraftItems(
    raw,
    inventory.blocksByScopedKey,
    inventory.answerKeyByScopedKey,
    fileName,
    inventory.answerKeyByPageKey,
    inventory.answerKeyByTypeKey
  );
  const items = deduplicateAndOrderDraftItems(verified);
  const report = auditExtractionBatch(items, inventory.expectedSourceCount, {
    engineMode: 'algorithmic_zero_ai',
  });
  return { inventory, items, report };
}

interface BenchmarkMetrics {
  promptTotal: number;
  promptPass: number;
  optionsTotal: number;
  optionsPass: number;
  answerTotal: number;
  answerPass: number;
  typeTotal: number;
  typePass: number;
  linkTotal: number;
  linkPass: number;
}

describe('Extraction & Answer-Linking 10-Case Benchmark Upgrade', () => {
  const metrics: BenchmarkMetrics = {
    promptTotal: 0,
    promptPass: 0,
    optionsTotal: 0,
    optionsPass: 0,
    answerTotal: 0,
    answerPass: 0,
    typeTotal: 0,
    typePass: 0,
    linkTotal: 0,
    linkPass: 0,
  };

  function record(
    category: 'prompt' | 'options' | 'answer' | 'type' | 'link',
    ok: boolean
  ) {
    metrics[`${category}Total`] += 1;
    if (ok) metrics[`${category}Pass`] += 1;
    assert.equal(ok, true, `Benchmark check failed for ${category}`);
  }

  it('Case 1: Clean 4-option MC with underline and red-text marks', () => {
    const doc = `--- Trang 1 ---
Câu 1: Thủ đô của Việt Nam là thành phố nào?
[[GẠCH_CHÂN:A. Hà Nội]]
B. Hải Phòng
C. Đà Nẵng
D. Cần Thơ

Câu 2: Kim loại nào dẫn điện tốt nhất ở điều kiện thường?
A. Đồng
[[CHỮ_ĐỎ:B. Bạc]]
C. Vàng
D. Nhôm`;

    const { items } = runPipeline(doc);
    assert.equal(items.length, 2);

    record('type', items[0].type === 'multiple_choice' && items[1].type === 'multiple_choice');
    record('prompt', items[0].prompt.includes('Thủ đô') && items[1].prompt.includes('Kim loại'));
    record('options', items[0].options?.length === 4 && items[1].options?.length === 4);
    record('answer', items[0].correctOption === 'A' && items[1].correctOption === 'B');
    record(
      'link',
      items[0].answerOrigin === 'official_doc' &&
        items[0].answerLocation === 'inline_underline' &&
        items[1].answerLocation === 'inline_color'
    );
  });

  it('Case 2: Dirty multi-line + 2-column MC (A|C / B|D) with wrapped text & noisy page footers', () => {
    const doc = `--- Trang 1 ---
Câu 1: Trong chuyển động thẳng đều, đại lượng nào sau đây
không đổi theo thời gian trên cả quãng đường?
A. Tọa độ của vật chuyển động    |    [[GẠCH_CHÂN:C. Vận tốc tức thời]]
B. Độ dịch chuyển tăng dần       |    D. Quãng đường đi được
Trang 1/4

Câu 2: Đơn vị của gia tốc trong hệ SI là
A. m/s    B. m.s    [[TÔ_SÁNG:C. m/s^2]]    D. N/kg
Page 1 of 4`;

    const { items } = runPipeline(doc);
    assert.equal(items.length, 2);

    const keys0 = (items[0].options || []).map((o) => o.key).join('');
    const keys1 = (items[1].options || []).map((o) => o.key).join('');
    record('type', items[0].type === 'multiple_choice' && items[1].type === 'multiple_choice');
    record('prompt', !items[0].prompt.includes('Trang 1/4') && items[0].prompt.includes('không đổi'));
    record('options', keys0 === 'ABCD' && keys1 === 'ABCD' && !items[0].options![3].text.includes('Trang 1/4'));
    record('answer', items[0].correctOption === 'C' && items[1].correctOption === 'C');
    record('link', !items[0].needsReview && !items[1].needsReview);
  });

  it('Case 3: End-of-doc answer key + section-scoped repeating Câu 1..N across Phần I & Phần II', () => {
    const doc = `--- Trang 1 ---
PHẦN I: ĐẠI SỐ
Câu 1: Tập hợp A = {1; 2} có bao nhiêu phần tử?
A. 1
B. 2
C. 3
D. 4

Câu 2: Nghiệm của phương trình 2x - 6 = 0 là?
A. 1
B. 2
C. 3
D. 4

PHẦN II: HÌNH HỌC
Câu 1: Tổng ba góc trong một tam giác bằng?
A. 90 độ
B. 180 độ
C. 270 độ
D. 360 độ

--- Trang 2 ---
BẢNG ĐÁP ÁN CHÍNH THỨC
PHẦN I
1.B 2.C
PHẦN II
1.B`;

    const { items } = runPipeline(doc);
    assert.equal(items.length, 3);
    record('type', items.every((i) => i.type === 'multiple_choice'));
    record('prompt', items[0].orderNumber === 1 && items[2].orderNumber === 1);
    record('options', items.every((i) => i.options?.length === 4));
    record('answer', items[0].correctOption === 'B' && items[1].correctOption === 'C' && items[2].correctOption === 'B');
    record('link', items[2].sectionIndex === 2 && items[2].answerLocation === 'doc_end_key');
  });

  it('Case 4: True/False statements across 1a Đ/1b S, vertical table, inline (Đ)/(S), underline marks & sharedContext', () => {
    const doc = `--- Trang 1 ---
PHẦN II. TRẮC NGHIỆM ĐÚNG - SAI
Dựa vào đoạn tư liệu sau để trả lời câu 1 đến câu 2:
Trong thí nghiệm đo gia tốc rơi tự do tại phòng thí nghiệm lớp 10B4, học sinh thả rơi hòn bi thép.

Câu 1: Xét tính đúng sai của các nhận định sau về thí nghiệm:
a) Chuyển động rơi tự do là chuyển động thẳng nhanh dần đều.
b) Vật nặng luôn rơi nhanh hơn vật nhẹ trong chân không.
c) Gia tốc rơi tự do phụ thuộc vào vĩ độ địa lý.
d) Công thức vận tốc là v = g.t^2.

Câu 2: Nhận định về đồ thị vận tốc - thời gian:
[[GẠCH_CHÂN:a) Đồ thị là đường thẳng đi qua gốc tọa độ.]]
b) Hệ số góc của đường thẳng là quãng đường.
[[CHỮ_ĐỎ:c) Diện tích dưới đường biểu diễn bằng quãng đường đi được.]]
d) Vận tốc luôn âm trong mọi hệ quy chiếu.

Câu 3: Phát biểu ngắn:
a) Nước sôi ở 100°C tại áp suất 1 atm (Đ)
b) Kim loại sắt không dẫn điện (S)
c) O2 là khí duy trì sự cháy (Đ)
d) CO2 nhẹ hơn không khí (S)

--- Trang 2 ---
ĐÁP ÁN PHẦN II
1a Đ, 1b S, 1c Đ, 1d S`;

    const { items } = runPipeline(doc);
    assert.equal(items.length, 3);
    record('type', items.every((i) => i.type === 'true_false'));
    record('prompt', Boolean(items[0].sharedContext?.includes('hòn bi thép')));
    record('options', items.every((i) => i.statements?.length === 4));
    record(
      'answer',
      JSON.stringify(items[0].statements?.map((s) => s.isTrue)) === '[true,false,true,false]' &&
        JSON.stringify(items[1].statements?.map((s) => s.isTrue)) === '[true,false,true,false]' &&
        JSON.stringify(items[2].statements?.map((s) => s.isTrue)) === '[true,false,true,false]'
    );
    record(
      'link',
      items[0].answerOrigin === 'official_doc' &&
        !items[0].needsReview &&
        !items[1].needsReview &&
        !items[2].needsReview
    );
  });

  it('Case 5: Short answer with below-question KQ, unit, rounding tolerance, parsedGivens & strict unit grading', () => {
    const doc = `--- Trang 1 ---
PHẦN III. TRẢ LỜI NGẮN
Câu 1: Cho một hình chữ nhật có chiều dài 5 cm và chiều rộng 2,5 cm. Tính diện tích hình chữ nhật đó (làm tròn đến hàng phần mười).
Đáp số: 12,5 cm

Câu 2: Một ô tô đi được 90 km trong 1,5 giờ. Tính vận tốc trung bình của ô tô.
KQ: 60 km/h (sai số ±0,5)`;

    const { items } = runPipeline(doc);
    assert.equal(items.length, 2);

    record('type', items[0].type === 'short_answer' && items[1].type === 'short_answer');
    record('prompt', Boolean(items[0].parsedGivens?.includes('chiều dài 5 cm')));
    record('options', items[0].acceptedUnit === 'cm' && items[0].numericTolerance === 0.05 && items[1].numericTolerance === 0.5);
    record('answer', Boolean(items[0].acceptedAnswers?.includes('12.5 cm')) && Boolean(items[1].acceptedAnswers?.includes('60 km/h')));
    record(
      'link',
      items[0].answerLocation === 'below_question' &&
        evaluateShortAnswer('12.5 cm', items[0].acceptedAnswers || [], items[0].numericTolerance) === true &&
        evaluateShortAnswer('12,5', items[0].acceptedAnswers || [], items[0].numericTolerance) === true &&
        evaluateShortAnswer('12.5 m', items[0].acceptedAnswers || [], items[0].numericTolerance) === false
    );
  });

  it('Case 6: Page-bottom answer keys (Đáp án trang N) + multi-item short answer line', () => {
    const doc = `--- Trang 1 ---
Câu 1: Phép nhân 6 x 2 bằng bao nhiêu?
Câu 2: Nửa chu vi hình chữ nhật dài 14 cm, rộng 10,5 cm bằng bao nhiêu cm?
Đáp án trang 1: Câu 1: 12; Câu 2: 24,5

--- Trang 2 ---
Câu 1: Phương trình x^2 = 9 có nghiệm dương là?
Đáp án trang 2: 1. 3`;

    const { items } = runPipeline(doc);
    assert.equal(items.length, 3);
    record('type', items.every((i) => i.type === 'short_answer'));
    record('prompt', items[0].orderNumber === 1 && items[1].orderNumber === 2 && items[2].orderNumber === 1);
    record('options', items[0].sourcePage === 'Trang 1' && items[2].sourcePage === 'Trang 2');
    record(
      'answer',
      Boolean(items[0].acceptedAnswers?.includes('12')) &&
        Boolean(items[1].acceptedAnswers?.includes('24.5')) &&
        Boolean(items[2].acceptedAnswers?.includes('3'))
    );
    record(
      'link',
      items[0].answerLocation === 'page_footer' &&
        items[2].answerLocation === 'page_footer' &&
        !items.some((i) => i.needsReview)
    );
  });

  it('Case 7: PDF 2-column independent question blocks reconstructed cleanly before mixed-type extraction', () => {
    const page1Lines = serializePdfPageRuns([
      { x: 40, y: 740, width: 200, str: 'Câu 1: Nguyên tử gồm hạt nhân và lớp vỏ gì?', markerKey: '' },
      { x: 40, y: 710, width: 80, str: 'A. Proton', markerKey: '' },
      { x: 40, y: 690, width: 80, str: 'B. Electron', markerKey: 'GẠCH_CHÂN+CHỮ_ĐỎ' },
      { x: 40, y: 670, width: 80, str: 'C. Neutron', markerKey: '' },
      { x: 40, y: 650, width: 80, str: 'D. Photon', markerKey: '' },
      { x: 320, y: 740, width: 220, str: 'Câu 2: Tính hóa trị cao nhất của N trong N2O5.', markerKey: '' },
      { x: 320, y: 710, width: 90, str: 'Đáp số: 5', markerKey: '' },
    ]);

    const doc = `--- Trang 1 ---\n${page1Lines.join('\n')}`;
    const { items } = runPipeline(doc, 'two_column.pdf');
    assert.equal(items.length, 2);
    record('type', items[0].type === 'multiple_choice' && items[1].type === 'short_answer');
    record('prompt', items[0].prompt.includes('Nguyên tử') && items[1].prompt.includes('N2O5'));
    record('options', items[0].options?.length === 4);
    record('answer', items[0].correctOption === 'B' && Boolean(items[1].acceptedAnswers?.includes('5')));
    record('link', !items[0].needsReview && !items[1].needsReview);
  });

  it('Case 8: Question spanning page break (crossPageMerged) + 5-option MC (A..E)', () => {
    const doc = `--- Trang 1 ---
Câu 1: Phát biểu nào sau đây đúng về lực ma sát trượt khi vật chuyển động trên mặt phẳng ngang?
[[GẠCH_CHÂN:A. Luôn ngược chiều chuyển động tương đối]]
B. Có độ lớn không phụ thuộc áp lực
Trang 1/2
--- Trang 2 ---
C. Có phương vuông góc với mặt tiếp xúc
D. Chỉ xuất hiện khi vật đứng yên
E. Luôn bằng trọng lực của vật`;

    const { items } = runPipeline(doc);
    assert.equal(items.length, 1);
    record('type', items[0].type === 'multiple_choice');
    record('prompt', items[0].crossPageMerged === true);
    record('options', items[0].options?.length === 5 && items[0].options[4].key === 'E');
    record('answer', items[0].correctOption === 'A');
    record('link', !items[0].needsReview && items[0].sourcePage === 'Trang 1–2');
  });

  it('Case 9: Unverified / AI-proposed-only question never auto-confirms and stays blocked from publish', () => {
    const doc = `--- Trang 1 ---
Câu 1: Giá trị pH của nước tinh khiết ở 25°C là?
A. 5
B. 6
C. 7
D. 8`;

    const { items, report } = runPipeline(doc);
    assert.equal(items.length, 1);
    // Simulate Admin calling "Nhờ AI gợi ý" without confirming
    const aiSuggested = [
      {
        ...items[0],
        aiProposedAnswer: 'C',
        aiProposedReason: 'Nước trung tính có pH = 7 ở 25°C.',
        answerOrigin: 'ai_proposed' as const,
      },
    ];
    const postReport = auditExtractionBatch(aiSuggested, 1);
    const mod = classifyDraftModeration(aiSuggested[0], postReport);

    record('type', aiSuggested[0].type === 'multiple_choice');
    record('prompt', aiSuggested[0].prompt.includes('pH'));
    record('options', aiSuggested[0].options?.length === 4);
    record('answer', aiSuggested[0].correctOption === null && aiSuggested[0].aiProposedAnswer === 'C');
    record('link', report.canPublish === false && postReport.canPublish === false && mod.category === 'needs_check');
  });

  it('Case 10: Multi-mark & mark-vs-key conflict flagged needs_review with teacherOriginalAnswer preserved', () => {
    const doc = `--- Trang 1 ---
Câu 1: Đánh dấu 2 đáp án:
[[GẠCH_CHÂN:A. Phương án thứ nhất]]
B. Phương án thứ hai
[[CHỮ_ĐỎ:C. Phương án thứ ba]]
D. Phương án thứ tư

Câu 2: Đề gạch chân A nhưng bảng ghi B:
[[GẠCH_CHÂN:A. Chọn A]]
B. Chọn B
C. Chọn C
D. Chọn D

--- Trang 2 ---
ĐÁP ÁN
2.B`;

    const { items, report } = runPipeline(doc);
    assert.equal(items.length, 2);

    record('type', items.every((i) => i.type === 'multiple_choice'));
    record('prompt', items.every((i) => i.prompt.length > 5));
    record('options', items.every((i) => i.options?.length === 4));
    record('answer', items[0].correctOption === null && items[1].correctOption === null);
    record(
      'link',
      items[0].reviewStatus === 'needs_review' &&
        items[0].teacherOriginalAnswer === 'A, C' &&
        items[1].reviewStatus === 'needs_review' &&
        Boolean(items[1].teacherOriginalAnswer?.includes('A')) &&
        Boolean(items[1].teacherOriginalAnswer?.includes('B')) &&
        report.canPublish === false
    );
  });

  it('Case 11: Short-answer with standalone "Đáp án" / "Trả lời" / "Đáp án:" above multi-line & >150-char answers', () => {
    const doc = `--- Trang 1 ---
PHẦN III. TRẢ LỜI NGẮN & TỰ LUẬN NGẮN
Câu 1: Tính diện tích hình thang có đáy lớn 8 cm, đáy nhỏ 4 cm và chiều cao 4,5 cm.
Đáp án
27 cm2

Câu 2: Trình bày ngắn gọn sự khác nhau giữa vận tốc trung bình và tốc độ trung bình trong chuyển động thẳng?
Đáp án
Tốc độ trung bình luôn không âm và tính bằng tổng quãng đường chia cho thời gian chuyển động, còn vận tốc trung bình là đại lượng vectơ có thể âm hay dương tùy theo chiều chuyển động được chọn trên trục tọa độ.
Lời giải:
Vận tốc trung bình phản ánh cả độ lớn lẫn hướng dịch chuyển.

Câu 3: Kể tên 2 kim loại kiềm thuộc nhóm IA trong bảng tuần hoàn?
Đáp án
1. Liti (Li)
2. Natri (Na)

Câu 4: Tính khối lượng riêng của khối kim loại nặng 245 g có thể tích 10 cm3.
Đáp án:
24,5 g/cm3
Lời giải: D = m / V = 245 / 10 = 24,5 g/cm3.`;

    const { items, report } = runPipeline(doc);
    assert.equal(items.length, 4);

    record('type', items.every((i) => i.type === 'short_answer'));
    record(
      'prompt',
      !items[0].prompt.includes('27 cm2') &&
        !items[1].prompt.includes('Tốc độ trung bình luôn') &&
        !items[2].prompt.includes('Liti') &&
        !items[3].prompt.includes('Lời giải')
    );
    record(
      'options',
      Boolean(items[1].acceptedAnswers && items[1].acceptedAnswers.length === 1 && items[1].acceptedAnswers[0].includes('âm hay dương')) &&
        Boolean(items[3].explanation?.recognitionCue.includes('D = m / V'))
    );
    record(
      'answer',
      Boolean(items[0].acceptedAnswers?.includes('27 cm2')) &&
        Boolean(items[2].acceptedAnswers?.some((a) => a.includes('Natri'))) &&
        Boolean(items[3].acceptedAnswers?.includes('24.5 g/cm3'))
    );
    record(
      'link',
      items.every((i) => i.reviewStatus === 'identified' && !i.needsReview && i.answerOrigin === 'official_doc') &&
        report.canPublish === true
    );
  });

  it('Case 12: Guards against false "điểm A. Tính B." splits, inner 1..4 sub-lists, and prompt "1-a, 2-b" key hijacking', () => {
    const doc = `--- Trang 1 ---
Câu 1: Cho điểm A. Nếu điểm B nằm trên đoạn thẳng nối với điểm C thì độ dài đoạn thẳng gấp đôi là bao nhiêu cm? Biết AB = 6 cm.
Đáp án: 12 cm

Câu 2: Cho các nhận định sau về chuyển động cơ:
1. Quỹ đạo là đường thẳng hoặc đường cong.
2. Vận tốc tức thời đặc trưng cho sự nhanh chậm tại một thời điểm.
3. Gia tốc luôn cùng hướng với vận tốc.
4. Vật đứng yên có gia tốc bằng không.
Số nhận định đúng với cặp 1-a, 2-b, 3-c trong bài là?
A. 1
B. 2
C. 3
D. 4

--- Trang 2 ---
ĐÁP ÁN
2.D`;

    const { items, report } = runPipeline(doc);
    assert.equal(items.length, 2);

    record('type', items[0].type === 'short_answer' && items[1].type === 'multiple_choice');
    record('prompt', items[0].prompt.includes('điểm B') && items[1].prompt.includes('4. Vật đứng yên'));
    record('options', items[1].options?.length === 4);
    record('answer', Boolean(items[0].acceptedAnswers?.includes('12 cm')) && items[1].correctOption === 'D');
    record('link', items.every((i) => !i.needsReview) && report.canPublish === true);
  });

  it('Case 13: Full 3-Part THPT Exam (MC + TF + Short Answer, repeating Câu 1..N) with multi-column & space-separated key tables', () => {
    const doc = `--- Trang 1 ---
PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN
Câu 1: Câu hỏi trắc nghiệm 1?
A. Một  B. Hai  C. Ba  D. Bốn
Câu 2: Câu hỏi trắc nghiệm 2?
A. Một  B. Hai  C. Ba  D. Bốn
Câu 3: Câu hỏi trắc nghiệm 3?
A. Một  B. Hai  C. Ba  D. Bốn
Câu 4: Câu hỏi trắc nghiệm 4?
A. Một  B. Hai  C. Ba  D. Bốn

PHẦN II. TRẮC NGHIỆM ĐÚNG - SAI
Câu 1: Xét tính đúng sai của 4 phát biểu A:
a) Ý 1a đúng.
b) Ý 1b sai.
c) Ý 1c đúng.
d) Ý 1d sai.
Câu 2: Xét tính đúng sai của 4 phát biểu B:
a) Ý 2a sai.
b) Ý 2b đúng.
c) Ý 2c đúng.
d) Ý 2d sai.

PHẦN III. TRẢ LỜI NGẮN
Câu 1: Tính giá trị X?
Câu 2: Tính giá trị Y?

--- Trang 2 ---
BẢNG ĐÁP ÁN CHÍNH THỨC
PHẦN I
| 1 | A | 3 | C |
| 2 | B | 4 | D |
PHẦN II
Câu   1   2
Đáp án   Đ-S-Đ-S   S-Đ-Đ-S
PHẦN III
Câu 1: 12,5 cm; Câu 2: 60 km/h`;

    const { items, report } = runPipeline(doc);
    assert.equal(items.length, 8);

    record(
      'type',
      items.slice(0, 4).every((i) => i.type === 'multiple_choice') &&
        items.slice(4, 6).every((i) => i.type === 'true_false') &&
        items.slice(6, 8).every((i) => i.type === 'short_answer')
    );
    record('prompt', items[0].sectionIndex === 1 && items[4].sectionIndex === 2 && items[6].sectionIndex === 3);
    record('options', items.slice(0, 4).every((i) => i.options?.length === 4) && items.slice(4, 6).every((i) => i.statements?.length === 4));
    record(
      'answer',
      items.slice(0, 4).map((i) => i.correctOption).join('') === 'ABCD' &&
        JSON.stringify(items[4].statements?.map((s) => s.isTrue)) === '[true,false,true,false]' &&
        JSON.stringify(items[5].statements?.map((s) => s.isTrue)) === '[false,true,true,false]' &&
        Boolean(items[6].acceptedAnswers?.includes('12.5 cm')) &&
        Boolean(items[7].acceptedAnswers?.includes('60 km/h'))
    );
    record('link', items.every((i) => !i.needsReview && i.answerOrigin === 'official_doc') && report.canPublish === true);
  });

  it('Case 14: DOCX XML (styles color reset + ilvl numbering reset + txbxContent + empty table cell) & PDF 2-column header/superscript', () => {
    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="RedNormal">
    <w:rPr><w:color w:val="FF0000"/></w:rPr>
  </w:style>
</w:styles>`;

    const numberingXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="Câu %1:"/></w:lvl>
    <w:lvl w:ilvl="1"><w:numFmt w:val="upperLetter"/><w:lvlText w:val="%2."/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="10"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="RedNormal"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr>
      <w:r><w:rPr><w:color w:val="000000"/></w:rPr><w:t>Hàm số bậc nhất có dạng nào?</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>y = ax + b (a ≠ 0)</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr>
      <w:r><w:t>y = ax^2</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr>
      <w:r><w:t>y = 1/x</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr>
      <w:r><w:t>y = c</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:drawing><w:txbxContent><w:p><w:r><w:t>Câu 2: Giá trị của 2^3 là bao nhiêu?</w:t></w:r></w:p></w:txbxContent></w:drawing></w:r>
    </w:p>
    <w:p><w:r><w:t>Đáp án</w:t></w:r></w:p>
    <w:p><w:r><w:t>8</w:t></w:r></w:p>
  </w:body>
</w:document>`;

    const docxText = parseWordDocumentXml(docXml, stylesXml, numberingXml);
    const docxResult = runPipeline(docxText, 'sample.docx');
    assert.equal(docxResult.items.length, 2);

    const pdfLines = serializePdfPageRuns([
      { x: 120, y: 790, width: 320, str: 'ĐỀ ÔN TẬP CHƯƠNG I - LỚP 10B4', markerKey: '' },
      { x: 40, y: 740, width: 180, str: 'Câu 1: Nghiệm dương của x', markerKey: '' },
      { x: 221, y: 745, width: 6, height: 7, str: '2', markerKey: '' },
      { x: 228, y: 740, width: 40, str: '= 16 là?', markerKey: '' },
      { x: 40, y: 710, width: 60, str: 'A. 2', markerKey: '' },
      { x: 40, y: 690, width: 60, str: 'B. 4', markerKey: 'GẠCH_CHÂN' },
      { x: 40, y: 670, width: 60, str: 'C. 8', markerKey: '' },
      { x: 40, y: 650, width: 60, str: 'D. 16', markerKey: '' },
      { x: 320, y: 740, width: 200, str: 'Câu 2: Tính chu vi hình vuông cạnh 5 cm.', markerKey: '' },
      { x: 320, y: 710, width: 90, str: 'Đáp số: 20 cm', markerKey: '' },
    ]);
    const pdfResult = runPipeline(`--- Trang 1 ---\n${pdfLines.join('\n')}`, 'two_col_sup.pdf');
    assert.equal(pdfResult.items.length, 2);

    record(
      'type',
      docxResult.items[0].type === 'multiple_choice' &&
        docxResult.items[1].type === 'short_answer' &&
        pdfResult.items[0].type === 'multiple_choice' &&
        pdfResult.items[1].type === 'short_answer'
    );
    record(
      'prompt',
      docxResult.items[1].prompt.includes('2^3') &&
        /x\s*2/.test(pdfResult.items[0].prompt) &&
        pdfResult.items[1].prompt.includes('chu vi')
    );
    record('options', docxResult.items[0].options?.length === 4 && pdfResult.items[0].options?.length === 4);
    record(
      'answer',
      docxResult.items[0].correctOption === 'A' &&
        Boolean(docxResult.items[1].acceptedAnswers?.includes('8')) &&
        pdfResult.items[0].correctOption === 'B' &&
        Boolean(pdfResult.items[1].acceptedAnswers?.includes('20 cm'))
    );
    record('link', docxResult.report.canPublish === true && pdfResult.report.canPublish === true);
  });

  it('Prints exact benchmark accuracy summary across all 14 cases (100% target verification)', () => {
    const pct = (p: number, t: number) => (t > 0 ? ((p / t) * 100).toFixed(1) : '0.0');
    console.log(
      `[Extraction Benchmark 14 Cases] Prompt=${pct(metrics.promptPass, metrics.promptTotal)}% | ` +
        `Options=${pct(metrics.optionsPass, metrics.optionsTotal)}% | ` +
        `Answer=${pct(metrics.answerPass, metrics.answerTotal)}% | ` +
        `Classification=${pct(metrics.typePass, metrics.typeTotal)}% | ` +
        `Linking=${pct(metrics.linkPass, metrics.linkTotal)}%`
    );
    assert.equal(metrics.promptPass, metrics.promptTotal);
    assert.equal(metrics.optionsPass, metrics.optionsTotal);
    assert.equal(metrics.answerPass, metrics.answerTotal);
    assert.equal(metrics.typePass, metrics.typeTotal);
    assert.equal(metrics.linkPass, metrics.linkTotal);
  });
});
