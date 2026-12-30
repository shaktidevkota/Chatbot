const SECTION_HEADING = /^\s*((?:(?:section|sec\.?|article|clause)\s+[\w().-]+|(?:दफा|धारा|अनुच्छेद)\s+[\d०-९]+)[^\r\n]*)/i;
const CHAPTER_HEADING = /^\s*(?:(?:chapter|part)\s+[ivxlcdm0-9]+(?:[.: -].*)?|(?:अध्याय|भाग)\s+[०-९\d]+(?:[.: -].*)?)$/i;
const MAX_CHUNK_LENGTH = 1800;

function splitLongText(text, maxLength) {
  const chunks = [];
  let remainder = text.trim();

  while (remainder.length > maxLength) {
    let splitAt = remainder.lastIndexOf('\n', maxLength);
    if (splitAt < maxLength * 0.55) {
      splitAt = remainder.lastIndexOf(' ', maxLength);
    }
    if (splitAt < maxLength * 0.55) {
      splitAt = maxLength;
    }

    chunks.push(remainder.slice(0, splitAt).trim());
    remainder = remainder.slice(splitAt).trim();
  }

  if (remainder) {
    chunks.push(remainder);
  }
  return chunks;
}

export function splitLegalText(text, maxLength = MAX_CHUNK_LENGTH) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const chunks = [];
  let section = '';
  let chapter = '';
  let buffer = '';
  let structureUncertain = true;

  const flush = () => {
    for (const content of splitLongText(buffer, maxLength)) {
      chunks.push({
        section: section || null,
        chapter: chapter || null,
        content,
        structureUncertain
      });
    }
    buffer = '';
  };

  for (const line of lines) {
    const chapterHeading = line.match(CHAPTER_HEADING);
    if (chapterHeading) {
      flush();
      chapter = chapterHeading[0].trim();
      structureUncertain = false;
      continue;
    }
    const heading = line.match(SECTION_HEADING);
    if (heading) {
      flush();
      section = heading[1].trim();
      structureUncertain = false;
    }

    const next = buffer ? `${buffer}\n${line}` : line;
    if (next.length > maxLength && buffer) {
      flush();
    }

    buffer = buffer ? `${buffer}\n${line}` : line;
    if (buffer.length >= maxLength) {
      flush();
    }
  }

  flush();
  return chunks
    .filter((chunk) => chunk.content.length > 0)
    .map((chunk, index) => ({
      id: `${index + 1}`,
      section: chunk.section,
      chapter: chunk.chapter,
      heading: chunk.section,
      hierarchy: chunk.section
        ? [chunk.chapter, chunk.section].filter(Boolean)
        : (chunk.chapter ? [chunk.chapter] : []),
      subsectionHierarchy: [],
      pageRange: null,
      structureUncertain: chunk.structureUncertain,
      content: chunk.content,
      embedding: null
    }));
}
