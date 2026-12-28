import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  isReddishHex,
  parsePowerPointSlideXml,
  parseStudyDocumentBuffer,
  parseWordDocumentXml,
  splitAnnotatedTextIntoChunks,
} from './docParser';

test('isReddishHex distinguishes red teacher markings from black/blue text', () => {
  assert.equal(isReddishHex('FF0000'), true);
  assert.equal(isReddishHex('#C00000'), true);
  assert.equal(isReddishHex('000000'), false);
  assert.equal(isReddishHex('1D4ED8'), false);
});

test('parseWordDocumentXml preserves BOTH black underline and red underline/color while ignoring bold & table borders', () => {
  const xml = `
    <w:document>
      <w:body>
        <w:p>
          <w:r><w:rPr><w:b/></w:rPr><w:t>Câu 1: Thủ đô Việt Nam là?</w:t></w:r>
        </w:p>
        <w:p>
          <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>A. Hà Nội</w:t></w:r>
          <w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>   B. Huế</w:t></w:r>
          <w:r><w:rPr><w:b/></w:rPr><w:t>   C. Đà Nẵng</w:t></w:r>
        </w:p>
        <w:tbl>
          <w:tblPr><w:tblBorders><w:bottom w:val="single"/></w:tblBorders></w:tblPr>
          <w:tr>
            <w:tc><w:tcPr><w:shd w:fill="FF0000"/></w:tcPr><w:p><w:r><w:t>Dữ kiện bảng</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:rPr><w:u w:val="single" w:color="FF0000"/></w:rPr><w:t>C. Đáp án gạch đỏ</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body>
    </w:document>
  `;
  const result = parseWordDocumentXml(xml);
  assert.ok(result.includes('[[GẠCH_CHÂN:A. Hà Nội]]'));
  assert.ok(result.includes('[[CHỮ_ĐỎ:   B. Huế]]'));
  assert.ok(result.includes('C. Đà Nẵng'));
  assert.ok(!result.includes('[[GẠCH_CHÂN:   C. Đà Nẵng]]'));
  assert.ok(!result.includes('[[CHỮ_ĐỎ:Dữ kiện bảng]]'));
  assert.ok(result.includes('[[GẠCH_CHÂN_ĐỎ:C. Đáp án gạch đỏ]]'));
});

test('parsePowerPointSlideXml preserves slide index, underline and red color', () => {
  const xml = `
    <p:sld>
      <a:p>
        <a:r><a:rPr u="sng"><a:solidFill><a:srgbClr val="EE0000"/></a:solidFill></a:rPr><a:t>C. Đáp án đúng</a:t></a:r>
      </a:p>
    </p:sld>
  `;
  const result = parsePowerPointSlideXml(xml, 3);
  assert.ok(result.includes('Slide 3'));
  assert.ok(result.includes('[[GẠCH_CHÂN+CHỮ_ĐỎ:C. Đáp án đúng]]'));
});

test('splitAnnotatedTextIntoChunks splits 50+ questions cleanly without breaking any question', () => {
  const blocks: string[] = ['--- Trang 1 ---'];
  for (let i = 1; i <= 52; i++) {
    if (i === 27) blocks.push('--- Trang 2 ---');
    blocks.push(`Câu ${i}: Nội dung câu hỏi số ${i}?\nA. Chọn A\nB. Chọn B\nC. Chọn C\nD. Chọn D`);
  }
  const chunks = splitAnnotatedTextIntoChunks(blocks.join('\n'), 3000, 15);
  assert.ok(chunks.length >= 4);
  const recombined = chunks.map((c) => c.text).join('\n');
  for (let i = 1; i <= 52; i++) {
    assert.ok(recombined.includes(`Câu ${i}:`), `Missing Câu ${i}`);
  }
});

test('parseStudyDocumentBuffer reads real zipped DOCX files with styles.xml inheritance cleanly', async () => {
  const zip = new JSZip();
  zip.file(
    'word/styles.xml',
    `<w:styles><w:style w:type="character" w:styleId="AnsRed"><w:rPr><w:u w:val="single"/><w:color w:val="C00000"/></w:rPr></w:style></w:styles>`
  );
  zip.file(
    'word/document.xml',
    `<w:document><w:body><w:p>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>B. Phương án </w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>gạch chân</w:t></w:r>
    </w:p><w:p>
      <w:r><w:rPr><w:rStyle w:val="AnsRed"/></w:rPr><w:t>C. Theo style</w:t></w:r>
    </w:p></w:body></w:document>`
  );
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const parsed = await parseStudyDocumentBuffer(
    buf,
    'de-cuong.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  assert.equal(parsed.kind, 'annotated_text');
  assert.ok(parsed.annotatedText?.includes('[[GẠCH_CHÂN:B. Phương án gạch chân]]'));
  assert.ok(parsed.annotatedText?.includes('[[GẠCH_CHÂN+CHỮ_ĐỎ:C. Theo style]]'));
});

test('parseStudyDocumentBuffer adapts to RTF, HTML-as-.doc, and UTF-16LE plain text', async () => {
  const rtf = String.raw`{\rtf1\ansi{\colortbl ;\red0\green0\blue0;\red200\green0\blue0;}\par Câu 1: \u272?áp án?\par \ul A. Đen gạch chân\ulnone\par \cf2 B. Chữ đỏ\cf1\par}`;
  const rtfParsed = await parseStudyDocumentBuffer(Buffer.from(rtf, 'utf8'), 'de-cuong.doc', 'application/msword');
  assert.equal(rtfParsed.kind, 'annotated_text');
  assert.ok(rtfParsed.annotatedText?.includes('Đáp án?'));
  assert.ok(rtfParsed.annotatedText?.includes('[[GẠCH_CHÂN:A. Đen gạch chân]]'));
  assert.ok(rtfParsed.annotatedText?.includes('[[CHỮ_ĐỎ:B. Chữ đỏ]]'));

  const htmlDoc = `<html><body><p>Câu 2: Thủ đô?</p><p><u>A. Hà Nội</u> | <span style="color:#c00000">B. Huế</span></p></body></html>`;
  const htmlParsed = await parseStudyDocumentBuffer(Buffer.from(htmlDoc, 'utf8'), 'word-web.doc', 'application/msword');
  assert.equal(htmlParsed.kind, 'annotated_text');
  assert.ok(htmlParsed.annotatedText?.includes('[[GẠCH_CHÂN:A. Hà Nội]]'));
  assert.ok(htmlParsed.annotatedText?.includes('[[CHỮ_ĐỎ:B. Huế]]'));

  const bomUtf16 = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from('Câu 3: Nước sôi ở?\nA. 50C\n<u>B. 100C</u>', 'utf16le'),
  ]);
  const txtParsed = await parseStudyDocumentBuffer(bomUtf16, 'de-vat-ly.txt', 'text/plain');
  assert.equal(txtParsed.kind, 'annotated_text');
  assert.ok(txtParsed.annotatedText?.includes('[[GẠCH_CHÂN:B. 100C]]'));
});

