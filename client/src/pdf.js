const MAX_FILE_SIZE = 15 * 1024 * 1024;
const MAX_PAGES = 80;
const MAX_TOTAL_TEXT = 350_000;
const MAX_PAGE_TEXT = 10_000;
let pdfjsPromise;

function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

export async function extractPdf(file) {
  if (!file || (!file.type.includes('pdf') && !file.name.toLowerCase().endsWith('.pdf'))) {
    throw new Error('Choose a PDF file.');
  }
  if (file.size > MAX_FILE_SIZE) {
    throw new Error('PDF exceeds the 15 MB local processing limit.');
  }

  const pdfjs = await loadPdfjs();
  const loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
  let document;
  try {
    document = await loadingTask.promise;
  } catch {
    await loadingTask.destroy().catch(() => {});
    throw new Error('Could not read this PDF. It may be damaged, encrypted, or unsupported.');
  }
  try {
    if (document.numPages > MAX_PAGES) {
      throw new Error(`PDF exceeds the ${MAX_PAGES}-page local processing limit.`);
    }

    const pages = [];
    let totalTextLength = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const text = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (text.length > MAX_PAGE_TEXT) {
        throw new Error(`PDF page ${pageNumber} exceeds the local text limit.`);
      }
      totalTextLength += text.length;
      if (totalTextLength > MAX_TOTAL_TEXT) {
        throw new Error('Extracted PDF text exceeds the 350,000-character local limit.');
      }
      pages.push({ pageNumber, text });
    }

    return {
      pages,
      pageCount: document.numPages,
      extractedCharacters: totalTextLength,
      hasExtractedText: totalTextLength > 0
    };
  } finally {
    await document.destroy();
  }
}

export function analyzeExtractedText(pages) {
  const fullText = pages.map((page) => page.text).filter(Boolean).join('\n');
  const unique = (values) => [...new Set(values)].slice(0, 12);
  const sentence = (text) => text.split(/(?<=[.!?])\s+|\n+/).find((item) => item.trim().length > 40)?.trim() || '';
  const dates = unique(fullText.match(/\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|20\d{2}[/-]\d{1,2}[/-]\d{1,2}|[12][0-9]{3}(?:[-/][0-9]{1,2}){0,2})\b/g) || []);
  const entities = unique(fullText.match(/\b(?:Government of Nepal|Supreme Court|District Court|Office|Mr\.|Mrs\.|Ms\.|Company|Corporation|Party|Applicant|Respondent)\b[^\n.,;]{0,80}/gi) || []);
  const obligationLines = fullText.split(/\n|(?<=[.;])\s+/).filter((line) => /\b(must|shall|required|obliged|responsibility|दायित्व|अनिवार्य|छ)\b/i.test(line)).slice(0, 12);
  const deadlineLines = fullText.split(/\n|(?<=[.;])\s+/).filter((line) => /\b(within|before|deadline|time limit|भित्र|म्याद|अवधि)\b/i.test(line)).slice(0, 12);
  const keyClauses = fullText.split(/\n|(?<=[.;])\s+/).filter((line) =>
    /\b(article|section|clause|right|rights|obligation|termination|payment|deadline|दफा|धारा|अनुच्छेद|अधिकार|दायित्व)\b/i.test(line)
  ).slice(0, 12);

  return {
    summary: sentence(fullText)
      ? `Direct-text preview: ${sentence(fullText)}`
      : 'No reliable extracted text summary could be generated.',
    summaryKind: 'extractive',
    keyClauses,
    dates,
    entities,
    obligations: obligationLines,
    deadlines: deadlineLines,
    uncertain: fullText.length === 0,
    generatedAt: new Date().toISOString()
  };
}
